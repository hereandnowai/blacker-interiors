import { createDb, seed } from "@designos/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RECURRING_JOBS } from "../src/jobs.js";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the sweep is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
let blacker = "";
let uae = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (tenant: string, name: string, due: string): Promise<string> =>
  one(`INSERT INTO app.leads(tenant_id,name,first_response_due_at) VALUES ($1,$2,${due})`, [tenant, name]);
const followUp = (tenant: string, leadId: string, due: string): Promise<string> =>
  one(`INSERT INTO app.activities(tenant_id,lead_id,kind,due_at) VALUES ($1,$2,'call',${due})`, [
    tenant,
    leadId,
  ]);
const sweep = (data: Record<string, unknown> = {}): Promise<unknown> =>
  dispatch({ db }, "crm-reminders", data);

beforeAll(async () => {
  await seed(urls.platform);
  const id = async (slug: string): Promise<string> =>
    (await pool.query("SELECT id FROM platform.tenants WHERE slug=$1", [slug])).rows[0].id as string;
  blacker = await id("blacker");
  uae = await id("test-interiors");
  await sweep(); // whatever other suites left due
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("crm-reminders", () => {
  it("raises what is due in every live workspace once, and nothing in a suspended one", async () => {
    const a = await lead(blacker, "Blacker late", "now() - interval '5 minutes'");
    const b = await lead(uae, "UAE late", "now() - interval '5 minutes'");
    const dueNow = await followUp(blacker, a, "now() - interval '1 minute'");
    const dueSoon = await followUp(uae, b, "now() + interval '10 minutes'");
    const dueLater = await followUp(uae, b, "now() + interval '2 hours'");
    const paused = await one(
      "INSERT INTO platform.tenants(slug,name,status,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$1,'suspended','IN','INR','en','mm','sqm','Asia/Kolkata')",
      [`paused-${String(Date.now())}`],
    );
    const pausedLead = await lead(paused, "Paused late", "now() - interval '5 minutes'");

    const live = (
      await pool.query("SELECT count(*)::int AS n FROM platform.tenants WHERE status IN ('trial','active')")
    ).rows[0].n as number;
    expect(await sweep()).toEqual({ tenants: live, followUps: 2, firstResponses: 2 });
    expect(await sweep()).toEqual({ tenants: live, followUps: 0, firstResponses: 0 });

    const stamped = await pool.query(
      "SELECT id FROM app.activities WHERE id = ANY($1) AND reminded_at IS NOT NULL",
      [[dueNow, dueSoon, dueLater]],
    );
    expect(stamped.rows.map((r) => r.id as string).sort()).toEqual([dueNow, dueSoon].sort());
    const alerted = await pool.query(
      "SELECT id FROM app.leads WHERE id = ANY($1) AND first_response_alerted_at IS NOT NULL",
      [[a, b, pausedLead]],
    );
    expect(alerted.rows.map((r) => r.id as string).sort()).toEqual([a, b].sort());

    // Each workspace's audit trail holds its own events only.
    const audit = await pool.query(
      "SELECT tenant_id, action, entity_id FROM app.audit_events WHERE action LIKE 'system.%' AND entity_id = ANY($1)",
      [[a, b, dueNow, dueSoon]],
    );
    expect(audit.rows).toHaveLength(4);
    for (const row of audit.rows)
      expect(row.tenant_id).toBe([a, dueNow].includes(row.entity_id as string) ? blacker : uae);

    // The late leads have no owner, so those who hand out leads are told: in their own workspace and nowhere else.
    const told = await pool.query(
      "SELECT tenant_id, lead_id, kind FROM app.notifications WHERE lead_id = ANY($1)",
      [[a, b, pausedLead]],
    );
    expect(new Set(told.rows.map((r) => r.lead_id as string))).toEqual(new Set([a, b]));
    for (const row of told.rows) {
      expect(row.kind).toBe("first_response_overdue");
      expect(row.tenant_id).toBe(row.lead_id === a ? blacker : uae);
    }
  });

  it("takes a lead time for follow-ups and rejects a bad one", async () => {
    const l = await lead(blacker, "Lead time", "now() + interval '1 day'");
    const inAnHour = await followUp(blacker, l, "now() + interval '50 minutes'");
    expect(await sweep()).toMatchObject({ followUps: 0 });
    expect(await sweep({ followUpLeadMinutes: 60 })).toMatchObject({ followUps: 1, firstResponses: 0 });
    const row = await pool.query("SELECT reminded_at FROM app.activities WHERE id=$1", [inAnHour]);
    expect(row.rows[0].reminded_at).not.toBeNull();
    await expect(sweep({ followUpLeadMinutes: -1 })).rejects.toBeInstanceOf(InvalidJobError);
    await expect(sweep({ followUpLeadMinutes: 1.5 })).rejects.toBeInstanceOf(InvalidJobError);
  });

  it("is scheduled every minute", () => {
    expect(RECURRING_JOBS).toContainEqual({ name: "crm-reminders", everyMs: 60_000, data: {} });
  });
});
