import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findActivities, openFollowUps } from "../src/activities.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let ravi = "";
let outsider = "";
let ashaLead = "";
let raviLead = "";
let otherLead = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (tenant: string, name: string, owner: string | null): Promise<string> =>
  one("INSERT INTO app.leads(tenant_id,name,owner_user_id) VALUES ($1,$2,$3)", [tenant, name, owner]);
const activity = (cols: string, values: string, params: unknown[] = [], leadId = ashaLead) =>
  pool.query(`INSERT INTO app.activities(tenant_id,lead_id,${cols}) VALUES ($1,$2,${values}) RETURNING id`, [
    T1,
    leadId,
    ...params,
  ]);

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  // Asia/Kolkata has no daylight saving, so "today" in the workspace is easy to reason about in the tests.
  for (const [id, slug] of [
    [T1, `act-a-${tag}`],
    [T2, `act-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (email: string, name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [email, name]);
  asha = await user(`asha-${tag}@act.example`, "Asha");
  ravi = await user(`ravi-${tag}@act.example`, "Ravi");
  outsider = await user(`outsider-${tag}@act.example`, "Outsider");
  const r1 = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T1]);
  const r2 = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T2]);
  for (const [tenant, userId, role] of [
    [T1, asha, r1],
    [T1, ravi, r1],
    [T2, outsider, r2],
  ] as const) {
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      tenant,
      userId,
      role,
    ]);
  }
  ashaLead = await lead(T1, "Asha's lead", asha);
  raviLead = await lead(T1, "Ravi's lead", ravi);
  otherLead = await lead(T2, "Other workspace lead", outsider);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("app.activities constraints", () => {
  it("needs a time: either when it is due or when it was done", async () => {
    await expect(activity("kind,done_at", "'call',now()")).resolves.toMatchObject({ rowCount: 1 });
    await expect(activity("kind,due_at", "'call',now() + interval '1 day'")).resolves.toMatchObject({
      rowCount: 1,
    });
    await expect(activity("kind", "'call'")).rejects.toThrow(/activities_planned_or_done/);
  });

  it("accepts only the known kinds; a note has text and is never planned", async () => {
    await expect(activity("kind,done_at", "'fax',now()")).rejects.toThrow(/check constraint/);
    await expect(
      activity("kind,summary,done_at", "'note','Wants a quiet study',now()"),
    ).resolves.toMatchObject({ rowCount: 1 });
    await expect(activity("kind,summary,done_at", "'note','   ',now()")).rejects.toThrow(
      /activities_content/,
    );
    await expect(activity("kind,summary,due_at", "'note','Later',now()")).rejects.toThrow(
      /activities_note_not_planned/,
    );
  });

  it("keeps a place on visits and meetings only, with both coordinates or neither, inside the globe", async () => {
    await expect(
      activity(
        "kind,due_at,location_text,latitude,longitude",
        "'site_visit',now(),'Anna Nagar',13.085,80.2101",
      ),
    ).resolves.toMatchObject({ rowCount: 1 });
    await expect(activity("kind,done_at,location_text", "'call',now(),'Office'")).rejects.toThrow(
      /activities_place_on_visit/,
    );
    await expect(activity("kind,done_at,latitude", "'site_visit',now(),13.08")).rejects.toThrow(
      /activities_coordinates/,
    );
    await expect(activity("kind,done_at,latitude,longitude", "'site_visit',now(),91,80")).rejects.toThrow(
      /check constraint/,
    );
  });

  it("refuses an assignee who is not a member, and a lead from another workspace", async () => {
    await expect(activity("kind,due_at,assignee_user_id", "'call',now(),$3", [ravi])).resolves.toMatchObject({
      rowCount: 1,
    });
    await expect(activity("kind,due_at,assignee_user_id", "'call',now(),$3", [outsider])).rejects.toThrow(
      /foreign key/,
    );
    await expect(activity("kind,done_at", "'call',now()", [], otherLead)).rejects.toThrow(/foreign key/);
  });

  it("goes with its lead when the lead is deleted", async () => {
    const gone = await lead(T1, "Short-lived", null);
    await activity("kind,done_at", "'call',now()", [], gone);
    await pool.query("DELETE FROM app.leads WHERE id=$1", [gone]);
    const left = await pool.query("SELECT count(*)::int AS n FROM app.activities WHERE lead_id=$1", [gone]);
    expect(left.rows[0].n).toBe(0);
  });
});

describe("findActivities and openFollowUps", () => {
  let timeline = "";
  let overdue = "";
  let later = "";

  beforeAll(async () => {
    timeline = await lead(T1, "Timeline lead", asha);
    const add = async (cols: string, values: string, params: unknown[] = []): Promise<string> =>
      (await activity(cols, values, params, timeline)).rows[0].id as string;
    await add("kind,summary,done_at,created_by", "'call','First call',now() - interval '3 days',$3", [asha]);
    await add("kind,summary,done_at,created_by", "'note','Prefers teak',now() - interval '1 day',$3", [ravi]);
    overdue = await add(
      "kind,summary,due_at,assignee_user_id,created_by",
      "'call','Call back',now() - interval '2 hours',$3,$3",
      [asha],
    );
    later = await add(
      "kind,due_at,assignee_user_id,location_text,latitude,longitude",
      "'site_visit',now() + interval '9 days',$3,'12 Lake View Road',13.085001,80.210199",
      [asha],
    );
    await activity(
      "kind,due_at,assignee_user_id",
      "'meeting',now() + interval '10 days',$3",
      [ravi],
      raviLead,
    );
  });

  it("lists a lead's follow-ups first (soonest first), then what happened (newest first)", async () => {
    const rows = await db.withTenant(T1, (tx) => findActivities(tx, { leadId: timeline }));
    expect(rows.map((r) => r.summary)).toEqual(["Call back", null, "Prefers teak", "First call"]);
    expect(rows[0]).toMatchObject({
      id: overdue,
      kind: "call",
      doneAt: null,
      assignee: { userId: asha, name: "Asha" },
      by: { name: "Asha" },
      location: null,
    });
    expect(rows[1]?.location).toEqual({
      text: "12 Lake View Road",
      latitude: 13.085001,
      longitude: 80.210199,
    });
    expect(rows[2]?.by?.name).toBe("Ravi");
    const [single] = await db.withTenant(T1, (tx) => findActivities(tx, { id: later }));
    expect(single?.kind).toBe("site_visit");
  });

  it("needs something to look for", async () => {
    await expect(db.withTenant(T1, (tx) => findActivities(tx, {}))).rejects.toThrow(
      /a project id or an activity id/,
    );
  });

  it("sorts open follow-ups into overdue, today and later for one person", async () => {
    const mine = await db.withTenant(T1, (tx) =>
      openFollowUps(tx, { assignee: asha, leads: "all", projects: "all" }),
    );
    const onTimeline = mine.filter((f) => f.lead?.id === timeline);
    expect(onTimeline.map((f) => [f.id, f.bucket])).toEqual([
      [overdue, "overdue"],
      [later, "later"],
    ]);
    expect(onTimeline[0]?.lead?.name).toBe("Timeline lead");
    expect(mine.every((f) => f.assignee?.userId === asha)).toBe(true);

    // Due in one minute: still to come today unless the test runs in the last minute of the workspace's day.
    const soon = (
      await activity(
        "kind,due_at,assignee_user_id",
        "'call',now() + interval '1 minute',$3",
        [asha],
        timeline,
      )
    ).rows[0].id as string;
    const again = await db.withTenant(T1, (tx) =>
      openFollowUps(tx, { assignee: asha, leads: "all", projects: "all" }),
    );
    expect(["today", "later"]).toContain(again.find((f) => f.id === soon)?.bucket);
    const minutesLeft = (
      await pool.query(
        "SELECT extract(epoch FROM (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') - (now() AT TIME ZONE 'Asia/Kolkata')) / 60 AS m",
      )
    ).rows[0].m as string;
    if (Number(minutesLeft) > 2) expect(again.find((f) => f.id === soon)?.bucket).toBe("today");
  });

  it("leaves out finished follow-ups and applies the own-leads rule", async () => {
    await pool.query("UPDATE app.activities SET done_at = now() WHERE id=$1", [overdue]);
    const mine = await db.withTenant(T1, (tx) =>
      openFollowUps(tx, { assignee: asha, leads: "all", projects: "all" }),
    );
    expect(mine.some((f) => f.id === overdue)).toBe(false);

    const everyone = await db.withTenant(T1, (tx) => openFollowUps(tx, { leads: "all", projects: "all" }));
    expect(everyone.some((f) => f.lead?.id === raviLead)).toBe(true);
    const asRavi = await db.withTenant(T1, (tx) =>
      openFollowUps(tx, { leads: { of: ravi }, projects: "none" }),
    );
    expect(asRavi.length).toBeGreaterThan(0);
    expect(asRavi.every((f) => f.lead?.id === raviLead)).toBe(true);
  });

  it("shows nothing from another workspace", async () => {
    expect(await db.withTenant(T2, (tx) => findActivities(tx, { leadId: timeline }))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => openFollowUps(tx, { leads: "all", projects: "all" }))).toEqual([]);
  });
});
