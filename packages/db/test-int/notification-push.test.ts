import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { saveNotificationPreferences } from "../src/notification-email.js";
import {
  claimNotificationPushes,
  countPushSubscriptions,
  finishNotificationPush,
  MAX_PUSH_DEVICES,
  removePushSubscription,
  savePushSubscription,
} from "../src/notification-push.js";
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
const endpoint = (name: string): string => `https://fcm.googleapis.com/fcm/send/${tag}-${name}`;
const subscribe = (userId: string, name: string, tenant = T1, key = "k") =>
  db.withTenant(tenant, (tx) =>
    savePushSubscription(tx, {
      tenantId: tenant,
      userId,
      endpoint: endpoint(name),
      p256dh: key.repeat(87),
      auth: "s".repeat(22),
      userAgent: `Browser ${name}`,
    }),
  );
const devices = async (userId: string, tenant = T1): Promise<string[]> =>
  (
    await pool.query(
      "SELECT endpoint FROM app.push_subscriptions WHERE tenant_id=$1 AND user_id=$2 ORDER BY endpoint",
      [tenant, userId],
    )
  ).rows.map((r) => (r.endpoint as string).split(`${tag}-`)[1] ?? "");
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
      "SELECT push_state AS state, push_note AS note, pushed_at IS NOT NULL AS pushed FROM app.notifications WHERE id=$1",
      [id],
    )
  ).rows[0] as Record<string, unknown>;
const claim = (limit = 50, tenant = T1) =>
  db.withTenant(tenant, (tx) => claimNotificationPushes(tx, { limit }));
const drain = (): Promise<unknown> =>
  pool.query(
    "UPDATE app.notifications SET push_state='skipped', push_note='test' WHERE tenant_id = ANY($1) AND push_state IN ('pending','sending')",
    [[T1, T2]],
  );

beforeAll(async () => {
  for (const [id, slug] of [
    [T1, `push-a-${tag}`],
    [T2, `push-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,'Push Studio','IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name,preferred_locale) VALUES ($1,$2,'ta')", [
      `${name.toLowerCase()}-${tag}@push.example`,
      name,
    ]);
  asha = await user("Asha");
  ravi = await user("Ravi");
  gone = await user("Gone");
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

describe("push subscriptions", () => {
  it("remembers each browser once per person and workspace, and forgets it on request", async () => {
    const first = await subscribe(asha, "laptop");
    expect(await db.withTenant(T1, (tx) => countPushSubscriptions(tx, asha))).toBe(1);
    // The same browser subscribing again only refreshes its keys.
    const again = await subscribe(asha, "laptop", T1, "n");
    expect(again.id).toBe(first.id);
    const row = await pool.query("SELECT p256dh, user_agent FROM app.push_subscriptions WHERE id=$1", [
      first.id,
    ]);
    expect(row.rows[0]).toEqual({ p256dh: "n".repeat(87), user_agent: "Browser laptop" });

    await subscribe(asha, "phone");
    await subscribe(ravi, "laptop");
    await subscribe(asha, "laptop", T2);
    expect(await devices(asha)).toEqual(["laptop", "phone"]);
    expect(await db.withTenant(T1, (tx) => countPushSubscriptions(tx, ravi))).toBe(1);
    expect(await db.withTenant(T2, (tx) => countPushSubscriptions(tx, asha))).toBe(1);

    // Nobody removes another person's browser, in this workspace or from another one.
    const remove = (userId: string, name: string, tenant = T1) =>
      db.withTenant(tenant, (tx) => removePushSubscription(tx, { userId, endpoint: endpoint(name) }));
    expect(await remove(ravi, "phone")).toBe(false);
    expect(await remove(asha, "phone", T2)).toBe(false);
    expect(await remove(asha, "phone")).toBe(true);
    expect(await remove(asha, "phone")).toBe(false);
    expect(await devices(asha)).toEqual(["laptop"]);
    expect(await devices(asha, T2)).toEqual(["laptop"]);
  });

  it("keeps a person's most recently used browsers when there are too many", async () => {
    await pool.query("DELETE FROM app.push_subscriptions WHERE tenant_id=$1 AND user_id=$2", [T1, ravi]);
    for (let n = 0; n < MAX_PUSH_DEVICES; n++) await subscribe(ravi, `d${String(n).padStart(2, "0")}`);
    // d00 was used a moment ago; d01 has not been used for the longest time.
    await pool.query(
      "UPDATE app.push_subscriptions SET created_at = now() - interval '2 days' WHERE user_id=$1 AND tenant_id=$2",
      [ravi, T1],
    );
    await pool.query(
      "UPDATE app.push_subscriptions SET created_at = now() - interval '9 days' WHERE user_id=$1 AND endpoint=$2",
      [ravi, endpoint("d01")],
    );
    await pool.query(
      "UPDATE app.push_subscriptions SET last_used_at = now() WHERE user_id=$1 AND endpoint=$2",
      [ravi, endpoint("d00")],
    );
    await subscribe(ravi, "new");
    const kept = await devices(ravi);
    expect(kept).toHaveLength(MAX_PUSH_DEVICES);
    expect(kept).toContain("new");
    expect(kept).toContain("d00");
    expect(kept).not.toContain("d01");
    await pool.query("DELETE FROM app.push_subscriptions WHERE tenant_id=$1 AND user_id=$2", [T1, ravi]);
  });

  it("refuses a subscription that could not be one", async () => {
    await expect(
      pool.query(
        "INSERT INTO app.push_subscriptions(tenant_id,user_id,endpoint,p256dh,auth) VALUES ($1,$2,'http://plain.example/x',$3,$4)",
        [T1, asha, "k".repeat(87), "s".repeat(22)],
      ),
    ).rejects.toThrow(/endpoint_check/);
    await expect(
      pool.query(
        "INSERT INTO app.push_subscriptions(tenant_id,user_id,endpoint,p256dh,auth) VALUES ($1,$2,'https://x.example/x','short',$3)",
        [T1, asha, "s".repeat(22)],
      ),
    ).rejects.toThrow(/p256dh_check/);
  });
});

describe("the push queue", () => {
  it("claims what is waiting once, with the reader's browsers, and records how it ended", async () => {
    await drain();
    await pool.query("DELETE FROM app.push_subscriptions WHERE tenant_id = ANY($1)", [[T1, T2]]);
    const laptop = await subscribe(asha, "laptop");
    const phone = await subscribe(asha, "phone");
    await subscribe(ravi, "desk");
    const older = await notify(asha, "Older Lead", 5);
    const newer = await notify(ravi, "Newer Lead", 1);

    const [first] = await claim(1);
    expect(first).toMatchObject({
      id: older,
      kind: "lead_assigned",
      subject: "Older Lead",
      to: { address: `asha-${tag}@push.example`, name: "Asha", locale: "ta" },
      workspace: { name: "Push Studio", slug: `push-a-${tag}`, timezone: "Asia/Kolkata", locale: "en" },
    });
    expect(first?.devices.map((d) => d.id).sort()).toEqual([laptop.id, phone.id].sort());
    expect(first?.devices[0]).toMatchObject({ p256dh: "k".repeat(87), auth: "s".repeat(22) });
    expect((await claim()).map((j) => j.id)).toEqual([newer]);
    expect(await claim()).toEqual([]);
    expect(await state(older)).toEqual({ state: "sending", note: null, pushed: false });

    // One browser took it, the other's subscription has gone: that one is forgotten.
    await db.withTenant(T1, (tx) =>
      finishNotificationPush(tx, { id: older, outcome: "sent", delivered: [laptop.id], gone: [phone.id] }),
    );
    expect(await state(older)).toEqual({ state: "sent", note: null, pushed: true });
    expect(await devices(asha)).toEqual(["laptop"]);
    const used = await pool.query(
      "SELECT last_used_at IS NOT NULL AS used FROM app.push_subscriptions WHERE id=$1",
      [laptop.id],
    );
    expect(used.rows).toEqual([{ used: true }]);

    // A late answer, or one from another workspace, changes nothing.
    await db.withTenant(T1, (tx) =>
      finishNotificationPush(tx, { id: older, outcome: "failed", note: "late" }),
    );
    expect((await state(older)).state).toBe("sent");
    await db.withTenant(T2, (tx) => finishNotificationPush(tx, { id: newer, outcome: "sent" }));
    expect((await state(newer)).state).toBe("sending");
    await db.withTenant(T1, (tx) =>
      finishNotificationPush(tx, { id: newer, outcome: "failed", note: "unavailable" }),
    );
    expect(await state(newer)).toEqual({ state: "failed", note: "unavailable", pushed: false });
    await expect(claim(0)).rejects.toThrow(/limit/);
    await expect(
      db.withTenant(T1, (tx) => finishNotificationPush(tx, { id: older, outcome: "sent", gone: ["x"] })),
    ).rejects.toThrow();
  });

  it("does not push what is too old, switched off, for someone who has left, or has nowhere to go", async () => {
    await drain();
    await pool.query("DELETE FROM app.push_subscriptions WHERE tenant_id=$1", [T1]);
    await subscribe(asha, "laptop");
    await pool.query(
      "INSERT INTO app.push_subscriptions(tenant_id,user_id,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4,$5)",
      [T1, gone, endpoint("left"), "k".repeat(87), "s".repeat(22)],
    );
    const old = await notify(asha, "Old Lead", 61);
    const wanted = await notify(asha, "Wanted Lead");
    const noDevice = await notify(ravi, "No Device Lead");
    const left = await notify(gone, "Left Lead");
    expect((await claim()).map((j) => j.id)).toEqual([wanted]);
    expect(await state(old)).toMatchObject({ state: "skipped", note: "expired" });
    expect(await state(noDevice)).toMatchObject({ state: "skipped", note: "no_device" });
    expect(await state(left)).toMatchObject({ state: "skipped", note: "inactive" });

    await db.withTenant(T1, (tx) =>
      saveNotificationPreferences(tx, {
        tenantId: T1,
        userId: asha,
        items: [{ kind: "lead_assigned", push: false }],
      }),
    );
    const unwanted = await notify(asha, "Unwanted Lead");
    expect(await claim()).toEqual([]);
    expect(await state(unwanted)).toMatchObject({ state: "skipped", note: "preference" });
    await pool.query("DELETE FROM app.notification_preferences WHERE tenant_id=$1", [T1]);

    // A worker that died while pushing leaves the row to be given up, not sent twice.
    await pool.query(
      "UPDATE app.notifications SET push_claimed_at = now() - interval '11 minutes' WHERE id=$1",
      [wanted],
    );
    expect(await claim()).toEqual([]);
    expect(await state(wanted)).toMatchObject({ state: "failed", note: "interrupted" });
  });
});
