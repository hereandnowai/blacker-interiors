import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findDuplicateLeads, mergeLeads } from "../src/duplicates.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let ravi = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (tenant: string, name: string, over: Record<string, unknown> = {}): Promise<string> => {
  const cols = Object.keys(over);
  return one(
    `INSERT INTO app.leads(tenant_id,name${cols.map((c) => `,${c}`).join("")}) VALUES ($1,$2${cols.map((_, i) => `,$${String(i + 3)}`).join("")})`,
    [tenant, name, ...Object.values(over)],
  );
};
const row = async (id: string): Promise<Record<string, unknown> | undefined> =>
  (await pool.query("SELECT * FROM app.leads WHERE id=$1", [id])).rows[0] as
    Record<string, unknown> | undefined;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `dup-a-${tag}`],
    [T2, `dup-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  asha = await one("INSERT INTO platform.users(email,display_name) VALUES ($1,'Asha')", [
    `asha-${tag}@dup.example`,
  ]);
  ravi = await one("INSERT INTO platform.users(email,display_name) VALUES ($1,'Ravi')", [
    `ravi-${tag}@dup.example`,
  ]);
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

describe("findDuplicateLeads", () => {
  it("finds other leads with the same phone or e-mail, says which, and stays inside the tenant", async () => {
    const original = await lead(T1, "Meena S", { phone: "+919884225678", email: "meena@example.com" });
    const byPhone = await lead(T1, "Meena (walk-in)", { phone: "+919884225678", owner_user_id: ravi });
    const byEmail = await lead(T1, "M. Subramanian", { email: "meena@example.com" });
    const byBoth = await lead(T1, "Meena again", { phone: "+919884225678", email: "meena@example.com" });
    await lead(T1, "Someone else", { phone: "+919840011223", email: "else@example.com" });
    await lead(T1, "No contact details");
    await lead(T2, "Other workspace Meena", { phone: "+919884225678", email: "meena@example.com" });

    const found = await db.withTenant(T1, (tx) => findDuplicateLeads(tx, original));
    expect(found.map((d) => [d.id, d.matchedOn])).toEqual([
      [byBoth, "both"],
      [byEmail, "email"],
      [byPhone, "phone"],
    ]); // newest first
    expect(found.find((d) => d.id === byPhone)).toMatchObject({
      name: "Meena (walk-in)",
      owner: { userId: ravi, name: "Ravi" },
      stage: { key: "new", kind: "open" },
    });
    // Seen from the other side, and nothing for a lead without contact details or from another tenant.
    const back = await db.withTenant(T1, (tx) => findDuplicateLeads(tx, byEmail));
    expect(back.map((d) => d.id).sort()).toEqual([original, byBoth].sort());
    const none = await lead(T1, "Nobody shares this", { phone: "+919000000001" });
    expect(await db.withTenant(T1, (tx) => findDuplicateLeads(tx, none))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => findDuplicateLeads(tx, original))).toEqual([]);
  });
});

describe("mergeLeads", () => {
  it("keeps the target's own values, fills its gaps, moves the history and removes the source", async () => {
    const target = await lead(T1, "Kumar R", {
      phone: "+919811100001",
      notes: "Called about a kitchen",
      owner_user_id: asha,
    });
    const source = await lead(T1, "R Kumar", {
      phone: "+919811100001",
      email: "kumar@example.com",
      city: "Chennai",
      budget_min_minor: 50_000_000,
      budget_max_minor: 80_000_000,
      budget_currency: "INR",
      notes: "Web form: 3BHK",
      owner_user_id: ravi,
      first_response_due_at: new Date(Date.now() + 3_600_000),
    });
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'call','Target call',now())",
      [T1, target],
    );
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'email','Source mail',now() - interval '2 days')",
      [T1, source],
    );
    await pool.query(
      "INSERT INTO app.lead_stage_events(tenant_id,lead_id,to_stage_id) SELECT $1,$2,stage_id FROM app.leads WHERE id=$2",
      [T1, source],
    );
    const sourceFirst = (await row(source))?.first_response_at as Date;

    const merged = await db.withTenant(T1, (tx) => mergeLeads(tx, { targetId: target, sourceId: source }));
    expect(merged.result).toBe("merged");
    expect(merged.removed).toMatchObject({ id: source, name: "R Kumar", email: "kumar@example.com" });
    expect(merged.removed).not.toHaveProperty("search");

    expect(await row(source)).toBeUndefined();
    expect(await row(target)).toMatchObject({
      name: "Kumar R",
      phone: "+919811100001",
      email: "kumar@example.com",
      city: "Chennai",
      budget_min_minor: "50000000",
      budget_max_minor: "80000000",
      budget_currency: "INR",
      notes: "Called about a kitchen\n\nWeb form: 3BHK",
      owner_user_id: asha, // the target's owner stays
      first_response_at: sourceFirst, // the earlier contact
    });
    expect((await row(target))?.first_response_due_at).not.toBeNull();
    const activities = await pool.query(
      "SELECT summary FROM app.activities WHERE lead_id=$1 ORDER BY done_at",
      [target],
    );
    expect(activities.rows.map((r) => r.summary as string)).toEqual(["Source mail", "Target call"]);
    const events = await pool.query("SELECT count(*)::int AS n FROM app.lead_stage_events WHERE lead_id=$1", [
      target,
    ]);
    expect(events.rows[0].n).toBe(1);
  });

  it("does not overwrite a budget the target already has", async () => {
    const target = await lead(T1, "Has budget", { budget_max_minor: 10_000, budget_currency: "INR" });
    const source = await lead(T1, "Other budget", {
      budget_min_minor: 5,
      budget_max_minor: 99_999,
      budget_currency: "INR",
    });
    await db.withTenant(T1, (tx) => mergeLeads(tx, { targetId: target, sourceId: source }));
    expect(await row(target)).toMatchObject({
      budget_min_minor: null,
      budget_max_minor: "10000",
      notes: null,
    });
  });

  it("refuses to merge a lead into itself, a missing lead, or across tenants", async () => {
    const a = await lead(T1, "A");
    const other = await lead(T2, "In another workspace");
    expect(await db.withTenant(T1, (tx) => mergeLeads(tx, { targetId: a, sourceId: a }))).toEqual({
      result: "same_lead",
    });
    expect(await db.withTenant(T1, (tx) => mergeLeads(tx, { targetId: a, sourceId: randomUUID() }))).toEqual({
      result: "not_found",
    });
    expect(await db.withTenant(T1, (tx) => mergeLeads(tx, { targetId: a, sourceId: other }))).toEqual({
      result: "not_found",
    });
    expect(await row(other)).toBeDefined();
  });
});
