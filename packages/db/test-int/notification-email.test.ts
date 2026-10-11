import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  claimNotificationEmails,
  EMAIL_MAX_ATTEMPTS,
  finishNotificationEmail,
  notificationPreferences,
  saveNotificationPreferences,
} from "../src/notification-email.js";
import { consumePoolQuota, consumeQuota } from "../src/quota.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const tag = randomUUID().slice(0, 6);
let asha = "";
let ravi = "";
let gone = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
/** A "lead given to you" notification for a new lead, written `minutesAgo` minutes ago. */
const notify = async (userId: string, name: string, minutesAgo = 0, tenant = T1): Promise<string> => {
  const lead = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [tenant, name]);
  return one(
    "INSERT INTO app.notifications(tenant_id,user_id,kind,lead_id,subject,created_at) VALUES ($1,$2,'lead_assigned',$3,$4, now() - make_interval(mins => $5::int))",
    [tenant, userId, lead, name, minutesAgo],
  );
};
const state = async (id: string): Promise<Record<string, unknown>> =>
  (
    await pool.query(
      "SELECT email_state AS state, email_note AS note, email_attempts AS attempts, emailed_at IS NOT NULL AS emailed FROM app.notifications WHERE id=$1",
      [id],
    )
  ).rows[0] as Record<string, unknown>;
const claim = (limit = 50, tenant = T1) =>
  db.withTenant(tenant, (tx) => claimNotificationEmails(tx, { limit }));
const finish = (id: string, outcome: "sent" | "skipped" | "failed" | "retry", note?: string, tenant = T1) =>
  db.withTenant(tenant, (tx) => finishNotificationEmail(tx, { id, outcome, ...(note ? { note } : {}) }));
/** Settles whatever earlier tests left claimable, so that each test starts with an empty queue. */
const drain = async (): Promise<void> => {
  await pool.query(
    "UPDATE app.notifications SET email_state='skipped', email_note='test' WHERE tenant_id = ANY($1) AND email_state IN ('pending','sending')",
    [[T1, T2]],
  );
};

beforeAll(async () => {
  for (const [id, slug, name, zone, locale] of [
    [T1, `mail-a-${tag}`, "Mail Studio", "Asia/Kolkata", "en"],
    [T2, `mail-b-${tag}`, "Other Studio", "Asia/Dubai", "ar"],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$3,'IN','INR',$5,'mm','sqm',$4)",
      [id, slug, name, zone, locale],
    );
  }
  const user = (name: string, locale: string | null): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name,preferred_locale) VALUES ($1,$2,$3)", [
      `${name.toLowerCase()}-${tag}@mail.example`,
      name,
      locale,
    ]);
  asha = await user("Asha", "ta");
  ravi = await user("Ravi", null);
  gone = await user("Gone", null);
  for (const t of [T1, T2]) {
    const role = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [t]);
    for (const [u, status] of [
      [asha, "active"],
      [ravi, "active"],
      [gone, "disabled"],
    ] as const)
      await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4)", [
        t,
        u,
        role,
        status,
      ]);
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("notification preferences", () => {
  it("is yes to everything until a person says otherwise, per workspace and per person", async () => {
    const all = await db.withTenant(T1, (tx) => notificationPreferences(tx, asha));
    expect(all).toEqual([
      { kind: "follow_up_due", email: true, push: true },
      { kind: "first_response_overdue", email: true, push: true },
      { kind: "lead_assigned", email: true, push: true },
      { kind: "quota_warning", email: true, push: true },
      { kind: "quote_approval_requested", email: true, push: true },
      { kind: "quote_decided", email: true, push: true },
      { kind: "invoice_due", email: true, push: true },
      { kind: "dispatch_payment_due", email: true, push: true },
      { kind: "milestone_payment_due", email: true, push: true },
      { kind: "render_done", email: true, push: true },
      { kind: "design_answered", email: true, push: true },
    ]);
    const saved = await db.withTenant(T1, (tx) =>
      saveNotificationPreferences(tx, {
        tenantId: T1,
        userId: asha,
        items: [
          { kind: "follow_up_due", email: false },
          { kind: "quota_warning", push: false },
        ],
      }),
    );
    expect(saved.find((p) => p.kind === "follow_up_due")).toEqual({
      kind: "follow_up_due",
      email: false,
      push: true,
    });
    expect(saved.find((p) => p.kind === "quota_warning")).toMatchObject({ email: true, push: false });
    // Saving one channel again leaves the other as it was.
    const again = await db.withTenant(T1, (tx) =>
      saveNotificationPreferences(tx, {
        tenantId: T1,
        userId: asha,
        items: [{ kind: "follow_up_due", push: false }],
      }),
    );
    expect(again.find((p) => p.kind === "follow_up_due")).toMatchObject({ email: false, push: false });

    const ravis = await db.withTenant(T1, (tx) => notificationPreferences(tx, ravi));
    expect(ravis.every((p) => p.email && p.push)).toBe(true);
    const elsewhere = await db.withTenant(T2, (tx) => notificationPreferences(tx, asha));
    expect(elsewhere.every((p) => p.email && p.push)).toBe(true);
    await expect(
      db.withTenant(T1, (tx) =>
        saveNotificationPreferences(tx, {
          tenantId: T1,
          userId: asha,
          items: [{ kind: "birthday" as never, email: false }],
        }),
      ),
    ).rejects.toThrow(/Unknown notification kind/);
    await pool.query("DELETE FROM app.notification_preferences WHERE tenant_id=$1", [T1]);
  });
});

describe("the e-mail queue", () => {
  it("claims what is waiting once, oldest first, with what the message needs", async () => {
    await drain();
    const older = await notify(asha, "Older Lead", 5);
    const newer = await notify(ravi, "Newer Lead", 1);
    const elsewhere = await notify(ravi, "Other Workspace Lead", 3, T2);

    const [first] = await claim(1);
    expect(first).toMatchObject({
      id: older,
      kind: "lead_assigned",
      subject: "Older Lead",
      projectId: null,
      attempt: 1,
      to: { address: `asha-${tag}@mail.example`, name: "Asha", locale: "ta" },
      workspace: { name: "Mail Studio", slug: `mail-a-${tag}`, timezone: "Asia/Kolkata", locale: "en" },
    });
    expect(first?.leadId).toMatch(/^[0-9a-f-]{36}$/);
    const rest = await claim();
    expect(rest.map((j) => j.id)).toEqual([newer]);
    expect(rest[0]?.to).toEqual({ address: `ravi-${tag}@mail.example`, name: "Ravi", locale: null });
    expect(await claim()).toEqual([]); // both are being sent
    expect(await state(older)).toMatchObject({ state: "sending", attempts: 1, emailed: false });

    await finish(older, "sent", "primary");
    expect(await state(older)).toEqual({ state: "sent", note: "primary", attempts: 1, emailed: true });
    // A row that is no longer being sent is not changed by a late answer, nor by another workspace.
    await finish(older, "failed", "late");
    expect((await state(older)).state).toBe("sent");
    await finish(newer, "sent", undefined, T2);
    expect((await state(newer)).state).toBe("sending");
    await finish(newer, "skipped", "quota");
    expect(await state(newer)).toMatchObject({ state: "skipped", note: "quota", emailed: false });

    expect((await claim(50, T2)).map((j) => [j.id, j.workspace.locale])).toEqual([[elsewhere, "ar"]]);
    await expect(claim(0)).rejects.toThrow(/limit/);
  });

  it("does not send what is too old, switched off, or for someone who has left", async () => {
    await drain();
    const old = await notify(asha, "Yesterday's Lead", 25 * 60);
    const unwanted = await notify(asha, "Unwanted Lead");
    const wanted = await notify(ravi, "Wanted Lead");
    const left = await notify(gone, "Left Lead");
    await db.withTenant(T1, (tx) =>
      saveNotificationPreferences(tx, {
        tenantId: T1,
        userId: asha,
        items: [{ kind: "lead_assigned", email: false }],
      }),
    );
    expect((await claim()).map((j) => j.id)).toEqual([wanted]);
    expect(await state(old)).toMatchObject({ state: "skipped", note: "expired" });
    expect(await state(unwanted)).toMatchObject({ state: "skipped", note: "preference" });
    expect(await state(left)).toMatchObject({ state: "skipped", note: "inactive" });
    await pool.query("DELETE FROM app.notification_preferences WHERE tenant_id=$1", [T1]);
  });

  it("tries again later after a passing failure, a few times, and picks up what a dead worker left", async () => {
    await drain();
    const id = await notify(ravi, "Flaky Lead");
    const waitedMinutes = (minutes: number) =>
      pool.query(
        "UPDATE app.notifications SET email_claimed_at = now() - make_interval(mins => $2::int) WHERE id=$1",
        [id, minutes],
      );
    expect((await claim()).map((j) => j.attempt)).toEqual([1]);
    await finish(id, "retry", "unavailable");
    expect(await state(id)).toMatchObject({ state: "pending", note: "unavailable", attempts: 1 });
    expect(await claim()).toEqual([]); // not straight away
    await waitedMinutes(4);
    expect(await claim()).toEqual([]);
    await waitedMinutes(6);
    expect((await claim()).map((j) => j.attempt)).toEqual([2]);

    // The worker died while sending: nothing happens for ten minutes, then the row is taken up again.
    expect(await claim()).toEqual([]);
    await waitedMinutes(11);
    expect((await claim()).map((j) => j.attempt)).toEqual([3]);

    await pool.query("UPDATE app.notifications SET email_attempts = $2 WHERE id=$1", [
      id,
      EMAIL_MAX_ATTEMPTS,
    ]);
    await finish(id, "retry", "unavailable");
    expect(await state(id)).toMatchObject({ state: "failed", note: "unavailable" });
    expect(await claim()).toEqual([]);
  });
});

describe("the allowance the whole installation shares", () => {
  const period = `test-${tag}`;
  const use = (cap: number) =>
    db.asPlatform("test: shared e-mail allowance", (tx) =>
      consumePoolQuota(tx, { scope: "email", key: "primary", period, cap }),
    );

  it("counts up to the cap, marks 80% once, and is separate from any workspace's own counter", async () => {
    expect(await use(5)).toEqual({ allowed: true, used: 1, cap: 5, crossed80: false });
    await use(5);
    await use(5);
    expect(await use(5)).toEqual({ allowed: true, used: 4, cap: 5, crossed80: true });
    expect(await use(5)).toEqual({ allowed: true, used: 5, cap: 5, crossed80: false });
    expect(await use(5)).toEqual({ allowed: false, used: 5, cap: 5, crossed80: false });
    expect(await use(6)).toMatchObject({ allowed: true, used: 6 }); // a raised cap applies at once

    const own = await db.withTenant(T1, (tx) =>
      consumeQuota(tx, { tenantId: T1, scope: "email", key: "primary", period, cap: 5 }),
    );
    expect(own).toMatchObject({ allowed: true, used: 1 });
    const rows = await pool.query(
      "SELECT tenant_id IS NULL AS shared, used::int AS used FROM platform.quota_counters WHERE scope='email' AND period=$1 ORDER BY 1",
      [period],
    );
    expect(rows.rows).toEqual([
      { shared: false, used: 1 },
      { shared: true, used: 6 },
    ]);
  });

  it("is out of a workspace's reach, and checks its arguments", async () => {
    await expect(
      db.withTenant(T1, (tx) => consumePoolQuota(tx, { scope: "email", key: "primary", period, cap: 5 })),
    ).rejects.toThrow();
    await expect(
      db.asPlatform("test: shared e-mail allowance", (tx) =>
        consumePoolQuota(tx, { scope: "E mail", key: "x", period, cap: 5 }),
      ),
    ).rejects.toThrow(/Invalid quota name/);
    await expect(
      db.asPlatform("test: shared e-mail allowance", (tx) =>
        consumePoolQuota(tx, { scope: "email", key: "x", period, cap: 1.5 }),
      ),
    ).rejects.toThrow(/whole numbers/);
  });
});
