import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findLeads } from "../src/leads.js";
import {
  awaitingFirstResponse,
  crmSettings,
  firstResponseDue,
  raiseReminders,
  saveCrmSettings,
  WORKING_CALENDAR_KEY,
} from "../src/sla.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let ravi = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (tenant: string, name: string, owner: string | null, due: string | null): Promise<string> =>
  one(
    `INSERT INTO app.leads(tenant_id,name,owner_user_id,first_response_due_at) VALUES ($1,$2,$3,${due ?? "NULL"})`,
    [tenant, name, owner],
  );
const leadRow = async (id: string): Promise<Record<string, Date | null>> =>
  (
    await pool.query(
      "SELECT first_response_at, first_response_alerted_at, first_response_due_at FROM app.leads WHERE id=$1",
      [id],
    )
  ).rows[0] as Record<string, Date | null>;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug, zone] of [
    [T1, `sla-a-${tag}`, "Asia/Kolkata"],
    [T2, `sla-b-${tag}`, "Asia/Dubai"],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm',$3)",
      [id, slug, zone],
    );
  }
  const user = (email: string, name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [email, name]);
  asha = await user(`asha-${tag}@sla.example`, "Asha");
  ravi = await user(`ravi-${tag}@sla.example`, "Ravi");
  const role = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T1]);
  for (const u of [asha, ravi])
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      T1,
      u,
      role,
    ]);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("timestamps", () => {
  it("come back from raw queries as the right instant, whatever time zone the server is set to", async () => {
    const [row] = await db.withTenant(T1, (tx) => tx.$queryRaw<{ at: Date }[]>`SELECT now() AS at`);
    expect(Math.abs((row?.at.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
  });
});

describe("crmSettings", () => {
  it("gives a tenant the defaults until it sets its own, on its own clock", async () => {
    const s = await db.withTenant(T1, (tx) => crmSettings(tx, T1));
    expect(s).toEqual({
      calendar: { days: [1, 2, 3, 4, 5, 6], start: "09:30", end: "18:30", holidays: [] },
      firstResponseMinutes: 120,
      timezone: "Asia/Kolkata",
    });
    // Monday 12 October 2026, 17:30 in India: one hour that day, one the next morning.
    expect(firstResponseDue(s, new Date("2026-10-12T17:30:00+05:30")).toISOString()).toBe(
      new Date("2026-10-13T10:30:00+05:30").toISOString(),
    );
  });

  it("saves a calendar per tenant, sorted, and reads it back", async () => {
    await db.withTenant(T2, (tx) =>
      saveCrmSettings(tx, {
        tenantId: T2,
        calendar: { days: [5, 1, 2, 3, 4], start: "08:00", end: "17:00", holidays: ["12-02", "2026-03-20"] },
        firstResponseMinutes: 60,
        userId: null,
      }),
    );
    const s = await db.withTenant(T2, (tx) => crmSettings(tx, T2));
    expect(s).toEqual({
      calendar: { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:00", holidays: ["12-02", "2026-03-20"] },
      firstResponseMinutes: 60,
      timezone: "Asia/Dubai",
    });
    // Friday 16 October 2026, 16:30 in Dubai: half an hour left, the rest on Monday.
    expect(firstResponseDue(s, new Date("2026-10-16T16:30:00+04:00")).toISOString()).toBe(
      new Date("2026-10-19T08:30:00+04:00").toISOString(),
    );
    expect((await db.withTenant(T1, (tx) => crmSettings(tx, T1))).firstResponseMinutes).toBe(120); // untouched
    await db.withTenant(T2, (tx) =>
      saveCrmSettings(tx, {
        tenantId: T2,
        calendar: { ...s.calendar, end: "18:00" },
        firstResponseMinutes: 90,
        userId: null,
      }),
    );
    const again = await db.withTenant(T2, (tx) => crmSettings(tx, T2));
    expect([again.calendar.end, again.firstResponseMinutes]).toEqual(["18:00", 90]);
  });

  it("refuses to save nonsense and ignores a stored value that is no longer valid", async () => {
    await expect(
      db.withTenant(T1, (tx) =>
        saveCrmSettings(tx, {
          tenantId: T1,
          calendar: { days: [], start: "09:30", end: "18:30", holidays: [] },
          firstResponseMinutes: 120,
          userId: null,
        }),
      ),
    ).rejects.toThrow();
    await pool.query(
      "INSERT INTO app.tenant_settings(tenant_id,key,value) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,key) DO UPDATE SET value = EXCLUDED.value",
      [T1, WORKING_CALENDAR_KEY, '{"days":"all week"}'],
    );
    const s = await db.withTenant(T1, (tx) => crmSettings(tx, T1));
    expect(s.calendar.days).toEqual([1, 2, 3, 4, 5, 6]);
    await pool.query("DELETE FROM app.tenant_settings WHERE tenant_id=$1", [T1]);
  });
});

describe("first response", () => {
  it("is the earliest contact logged on the lead; a note or a planned follow-up is not a response", async () => {
    const id = await lead(T1, "Waiting", asha, "now() + interval '2 hours'");
    const add = (kind: string, cols: string, values: string): Promise<string> =>
      one(`INSERT INTO app.activities(tenant_id,lead_id,kind,${cols}) VALUES ($1,$2,$3,${values})`, [
        T1,
        id,
        kind,
      ]);
    await add("note", "summary,done_at", "'Budget unclear',now()");
    const planned = await add("call", "due_at", "now() + interval '1 hour'");
    expect((await leadRow(id)).first_response_at).toBeNull();

    await pool.query("UPDATE app.activities SET done_at = now() - interval '10 minutes' WHERE id=$1", [
      planned,
    ]);
    const first = (await leadRow(id)).first_response_at;
    expect(first).not.toBeNull();
    await add("email", "done_at", "now()"); // a later contact does not move it
    expect((await leadRow(id)).first_response_at).toEqual(first);
    await add("call", "done_at", "now() - interval '30 minutes'"); // an earlier one, logged late, does
    expect((await leadRow(id)).first_response_at?.getTime()).toBeLessThan(first?.getTime() ?? 0);

    const [row] = await db.withTenant(T1, (tx) => findLeads(tx, { id }));
    expect(row?.firstResponseAt).toEqual((await leadRow(id)).first_response_at);
    expect(row?.firstResponseDueAt).not.toBeNull();
  });

  it("lists open leads still waiting, most urgent first, by owner and optionally the unassigned ones", async () => {
    const late = await lead(T1, "Late", asha, "now() - interval '1 hour'");
    const soon = await lead(T1, "Soon", asha, "now() + interval '1 hour'");
    const nobody = await lead(T1, "Nobody's", null, "now() + interval '30 minutes'");
    const ravis = await lead(T1, "Ravi's", ravi, "now() + interval '5 minutes'");
    await lead(T1, "No timer", asha, null);
    const answered = await lead(T1, "Answered", asha, "now() - interval '2 hours'");
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,done_at) VALUES ($1,$2,'call',now())",
      [T1, answered],
    );
    const lost = await lead(T1, "Lost already", asha, "now() - interval '3 hours'");
    await pool.query(
      "UPDATE app.leads SET stage_id = (SELECT id FROM app.pipeline_stages WHERE tenant_id=$1 AND key='lost'), lost_reason_id = (SELECT id FROM app.lost_reasons WHERE tenant_id=$1 AND key='price') WHERE id=$2",
      [T1, lost],
    );

    const names = async (filter: Parameters<typeof awaitingFirstResponse>[1]): Promise<string[]> =>
      (await db.withTenant(T1, (tx) => awaitingFirstResponse(tx, filter))).map((r) => r.lead.name);
    expect((await names({ owner: asha })).filter((n) => n !== "Waiting")).toEqual(["Late", "Soon"]);
    expect((await names({ owner: asha, orUnassigned: true })).filter((n) => n !== "Waiting")).toEqual([
      "Late",
      "Nobody's",
      "Soon",
    ]);
    expect(await names({ owner: ravi })).toEqual(["Ravi's"]);
    const all = await db.withTenant(T1, (tx) => awaitingFirstResponse(tx, {}));
    expect(all.find((r) => r.lead.id === late)).toMatchObject({ overdue: true, owner: { name: "Asha" } });
    expect(all.find((r) => r.lead.id === soon)?.overdue).toBe(false);
    expect(all.find((r) => r.lead.id === nobody)?.owner).toBeNull();
    expect(all.some((r) => r.lead.id === ravis)).toBe(true);
    expect(await db.withTenant(T2, (tx) => awaitingFirstResponse(tx, {}))).toEqual([]);
  });
});

describe("raiseReminders", () => {
  it("raises each follow-up reminder and each overdue alert once, with an audit event, per tenant", async () => {
    await db.withTenant(T1, (tx) => raiseReminders(tx, { followUpLeadMinutes: 15 })); // clear what earlier tests left
    const fresh = await lead(T1, "Reminder lead", asha, "now() - interval '1 minute'");
    const add = (due: string): Promise<string> =>
      one(
        `INSERT INTO app.activities(tenant_id,lead_id,kind,due_at,assignee_user_id) VALUES ($1,$2,'call',${due},$3)`,
        [T1, fresh, asha],
      );
    const overdue = await add("now() - interval '1 hour'");
    const soon = await add("now() + interval '10 minutes'");
    const later = await add("now() + interval '3 hours'");

    // Another tenant's sweep does not touch this tenant's rows.
    expect(await db.withTenant(T2, (tx) => raiseReminders(tx, { followUpLeadMinutes: 15 }))).toEqual({
      followUps: 0,
      firstResponses: 0,
    });
    expect(await db.withTenant(T1, (tx) => raiseReminders(tx, { followUpLeadMinutes: 15 }))).toEqual({
      followUps: 2,
      firstResponses: 1,
    });
    expect(await db.withTenant(T1, (tx) => raiseReminders(tx, { followUpLeadMinutes: 15 }))).toEqual({
      followUps: 0,
      firstResponses: 0,
    });

    const reminded = await pool.query(
      "SELECT id FROM app.activities WHERE lead_id=$1 AND reminded_at IS NOT NULL",
      [fresh],
    );
    expect(reminded.rows.map((r) => r.id as string).sort()).toEqual([overdue, soon].sort());
    expect((await leadRow(fresh)).first_response_alerted_at).not.toBeNull();
    const audit = await pool.query(
      "SELECT action, entity_type, entity_id, actor_kind FROM app.audit_events WHERE tenant_id=$1 AND entity_id = ANY($2) ORDER BY action, entity_id",
      [T1, [overdue, soon, later, fresh]],
    );
    expect(audit.rows).toEqual(
      [
        {
          action: "system.follow_up.reminder",
          entity_type: "activity",
          entity_id: overdue,
          actor_kind: "system",
        },
        {
          action: "system.follow_up.reminder",
          entity_type: "activity",
          entity_id: soon,
          actor_kind: "system",
        },
        {
          action: "system.lead.first_response_overdue",
          entity_type: "lead",
          entity_id: fresh,
          actor_kind: "system",
        },
      ].sort((a, b) => (a.action + a.entity_id < b.action + b.entity_id ? -1 : 1)),
    );
    await expect(db.withTenant(T1, (tx) => raiseReminders(tx, { followUpLeadMinutes: -1 }))).rejects.toThrow(
      /whole number/,
    );
  });
});
