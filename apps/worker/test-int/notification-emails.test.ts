import { createDb, seed } from "@designos/db";
import { createMockEmailProvider, type EmailRoutes } from "@designos/integrations-email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RECURRING_JOBS } from "../src/jobs.js";
import type { Deps } from "../src/processors.js";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the sweep is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const today = new Date().toISOString().slice(0, 10);
let blacker = "";
let uae = "";
let blackerAdmin = "";
let uaeAdmin = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
/** A "lead given to you" notification that is waiting to go out. */
const waiting = async (tenant: string, userId: string, name: string): Promise<string> => {
  const lead = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [tenant, name]);
  return one(
    "INSERT INTO app.notifications(tenant_id,user_id,kind,lead_id,subject) VALUES ($1,$2,'lead_assigned',$3,$4)",
    [tenant, userId, lead, name],
  );
};
const stateOf = async (id: string): Promise<{ state: string; note: string | null }> =>
  (
    await pool.query("SELECT email_state AS state, email_note AS note FROM app.notifications WHERE id=$1", [
      id,
    ])
  ).rows[0] as { state: string; note: string | null };
const used = async (tenant: string | null, key: string): Promise<number> =>
  ((
    await pool.query(
      "SELECT used::int AS used FROM platform.quota_counters WHERE scope='email' AND key=$2 AND period=$3 AND tenant_id IS NOT DISTINCT FROM $1",
      [tenant, key, today],
    )
  ).rows[0]?.used as number | undefined) ?? 0;

/** Mock routes and the dependencies built on them. */
function setup(o: { primaryCap?: number; fallbackCap?: number | null; tenantCap?: number } = {}) {
  const primary = createMockEmailProvider("primary");
  const fallback = createMockEmailProvider("fallback");
  const routes: EmailRoutes = {
    primary: { provider: primary, from: "no-reply@designos.example", dailyCap: o.primaryCap ?? 300 },
    fallback:
      o.fallbackCap === null
        ? null
        : { provider: fallback, from: "owner@mailbox.example", dailyCap: o.fallbackCap ?? 100 },
  };
  const warnings: string[] = [];
  const deps: Deps = {
    db,
    email: { routes, publicUrl: "https://designos.example.test", tenantDailyCap: o.tenantCap ?? 100 },
    warn: (_details, message) => warnings.push(message),
  };
  return { primary, fallback, deps, warnings, sweep: () => dispatch(deps, "notification-emails", {}) };
}

beforeAll(async () => {
  await seed(urls.platform);
  const tenant = async (slug: string): Promise<string> =>
    (await pool.query("SELECT id FROM platform.tenants WHERE slug=$1", [slug])).rows[0].id as string;
  const user = async (email: string): Promise<string> =>
    (await pool.query("SELECT id FROM platform.users WHERE email=$1", [email])).rows[0].id as string;
  blacker = await tenant("blacker");
  uae = await tenant("test-interiors");
  blackerAdmin = await user("admin@blacker.example");
  uaeAdmin = await user("admin@test-interiors.example");
});

beforeEach(async () => {
  // Whatever other tests left waiting, and today's counters, are out of the way.
  await pool.query(
    "UPDATE app.notifications SET email_state='skipped', email_note='test' WHERE email_state IN ('pending','sending')",
  );
  await pool.query("DELETE FROM platform.quota_counters WHERE scope='email'");
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("notification-emails", () => {
  it("is scheduled, checks its payload, and does nothing while e-mail is off", async () => {
    expect(RECURRING_JOBS.map((j) => j.name)).toContain("notification-emails");
    await expect(dispatch({ db }, "notification-emails", { batch: 0 })).rejects.toBeInstanceOf(
      InvalidJobError,
    );
    const id = await waiting(blacker, blackerAdmin, "Off Lead");
    expect(await dispatch({ db }, "notification-emails", {})).toEqual({
      tenants: 0,
      sent: 0,
      skipped: 0,
      retried: 0,
      failed: 0,
    });
    expect(await dispatch({ db, email: null }, "notification-emails", {})).toMatchObject({ sent: 0 });
    expect(await stateOf(id)).toEqual({ state: "pending", note: null });
  });

  it("sends what is waiting in every live workspace, in each reader's language, and counts it", async () => {
    const a = await waiting(blacker, blackerAdmin, "Anitha Kumar");
    const b = await waiting(uae, uaeAdmin, "Noor Al Hashimi");
    const { primary, fallback, sweep } = setup();
    expect(await sweep()).toMatchObject({ sent: 2, skipped: 0, retried: 0, failed: 0 });
    expect(fallback.sent).toEqual([]);

    const toBlacker = primary.sent.find((m) => m.to.address === "admin@blacker.example");
    expect(toBlacker).toMatchObject({
      from: { address: "no-reply@designos.example", name: "Blacker Interiors" },
      subject: "A lead was given to you: Anitha Kumar",
    });
    expect(toBlacker?.text).toMatch(
      /Anitha Kumar is now your lead\.[\s\S]+https:\/\/designos\.example\.test\/t\/blacker\/leads\/[0-9a-f-]{36}/,
    );
    expect(toBlacker?.html).toContain('dir="ltr"');
    // Test Interiors works in Arabic, and its admin has not chosen another language.
    const toUae = primary.sent.find((m) => m.to.address === "admin@test-interiors.example");
    expect(toUae?.subject).toBe("تم إسناد عميل محتمل إليك: Noor Al Hashimi");
    expect(toUae?.html).toContain('dir="rtl"');
    expect(toUae?.text).toContain("/t/test-interiors/leads/");

    expect(await stateOf(a)).toEqual({ state: "sent", note: "primary" });
    expect(await stateOf(b)).toEqual({ state: "sent", note: "primary" });
    expect([await used(blacker, "send"), await used(uae, "send"), await used(null, "primary")]).toEqual([
      1, 1, 2,
    ]);
    // Nothing is sent twice.
    expect(await sweep()).toMatchObject({ sent: 0 });
    expect(primary.sent).toHaveLength(2);
  });

  it("stops at a workspace's own daily allowance and tells its admins at 80%", async () => {
    const ids: string[] = [];
    for (const n of [1, 2, 3, 4, 5, 6])
      ids.push(await waiting(blacker, blackerAdmin, `Cap Lead ${String(n)}`));
    const other = await waiting(uae, uaeAdmin, "Other Workspace");
    const { primary, sweep } = setup({ tenantCap: 5 });
    expect(await sweep()).toMatchObject({ sent: 6, skipped: 1 }); // five here, one in the other workspace
    const states = await Promise.all(ids.map(stateOf));
    expect(states.filter((s) => s.state === "sent")).toHaveLength(5);
    expect(states.filter((s) => s.state === "skipped")).toEqual([
      { state: "skipped", note: "workspace_allowance" },
    ]);
    expect((await stateOf(other)).state).toBe("sent");
    expect(primary.sent).toHaveLength(6);

    const audit = await pool.query(
      "SELECT after FROM app.audit_events WHERE tenant_id=$1 AND action='system.quota.80_percent' AND entity_id=$2",
      [blacker, `email:send:${today}`],
    );
    expect(audit.rows).toEqual([{ after: { used: 4, cap: 5 } }]);
    const told = await pool.query(
      "SELECT user_id, detail FROM app.notifications WHERE tenant_id=$1 AND kind='quota_warning' AND subject='email:send' AND email_state='pending'",
      [blacker],
    );
    expect(told.rows.map((r) => r.user_id as string)).toContain(blackerAdmin);
    expect(told.rows[0]?.detail).toEqual({ used: 4, cap: 5 });
    await pool.query("DELETE FROM app.notifications WHERE kind='quota_warning' AND subject='email:send'");
  });

  it("moves to the fallback when the relay's day is used up, and stops when both are", async () => {
    const ids = [
      await waiting(blacker, blackerAdmin, "Pool Lead 1"),
      await waiting(blacker, blackerAdmin, "Pool Lead 2"),
      await waiting(blacker, blackerAdmin, "Pool Lead 3"),
    ];
    const { primary, fallback, sweep, warnings } = setup({ primaryCap: 1, fallbackCap: 1 });
    expect(await sweep()).toMatchObject({ sent: 2, skipped: 1 });
    expect(primary.sent.map((m) => m.subject)).toEqual(["A lead was given to you: Pool Lead 1"]);
    expect(fallback.sent.map((m) => [m.subject, m.from.address])).toEqual([
      ["A lead was given to you: Pool Lead 2", "owner@mailbox.example"],
    ]);
    expect(await Promise.all(ids.map(stateOf))).toEqual([
      { state: "sent", note: "primary" },
      { state: "sent", note: "fallback" },
      { state: "skipped", note: "allowance" },
    ]);
    expect([await used(null, "primary"), await used(null, "fallback")]).toEqual([1, 1]);
    expect(warnings).toEqual([
      "e-mail allowance for the whole installation is at 80% for today",
      "e-mail allowance for the whole installation is at 80% for today",
    ]);
  });

  it("uses the fallback when the relay cannot be reached, and tries again later when nothing can", async () => {
    const first = await waiting(blacker, blackerAdmin, "Down Lead 1");
    const both = setup();
    both.primary.failWith = "unavailable";
    expect(await both.sweep()).toMatchObject({ sent: 1, retried: 0 });
    expect(both.fallback.sent).toHaveLength(1);
    expect(await stateOf(first)).toEqual({ state: "sent", note: "fallback" });

    const second = await waiting(blacker, blackerAdmin, "Down Lead 2");
    const alone = setup({ fallbackCap: null });
    alone.primary.failWith = "unavailable";
    expect(await alone.sweep()).toMatchObject({ sent: 0, retried: 1 });
    expect(await stateOf(second)).toEqual({ state: "pending", note: "unavailable" });
    // Not straight away: the next sweep leaves it alone.
    alone.primary.failWith = null;
    expect(await alone.sweep()).toMatchObject({ sent: 0, retried: 0 });
    await pool.query(
      "UPDATE app.notifications SET email_claimed_at = now() - interval '6 minutes' WHERE id=$1",
      [second],
    );
    expect(await alone.sweep()).toMatchObject({ sent: 1 });
    expect(await stateOf(second)).toEqual({ state: "sent", note: "primary" });
  });

  it("gives up on a message the server refuses for good, without trying the fallback", async () => {
    const id = await waiting(blacker, blackerAdmin, "Refused Lead");
    const { primary, fallback, sweep } = setup();
    primary.failWith = "rejected";
    expect(await sweep()).toMatchObject({ sent: 0, failed: 1 });
    expect(fallback.sent).toEqual([]);
    expect(await stateOf(id)).toEqual({ state: "failed", note: "rejected" });
    primary.failWith = null;
    expect(await sweep()).toMatchObject({ sent: 0, failed: 0 });
  });
});
