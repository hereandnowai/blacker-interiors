import { createDb, seed } from "@designos/db";
import { createMockPushProvider, PushError, type PushProvider } from "@designos/integrations-push";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RECURRING_JOBS } from "../src/jobs.js";
import type { Deps } from "../src/processors.js";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the sweep is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
let blacker = "";
let uae = "";
let blackerAdmin = "";
let uaeAdmin = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const endpoint = (name: string): string => `https://fcm.googleapis.com/fcm/send/worker-test-${name}`;
const device = (tenant: string, userId: string, name: string): Promise<string> =>
  one("INSERT INTO app.push_subscriptions(tenant_id,user_id,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4,$5)", [
    tenant,
    userId,
    endpoint(name),
    "k".repeat(87),
    "s".repeat(22),
  ]);
const waiting = async (tenant: string, userId: string, name: string): Promise<string> => {
  const lead = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [tenant, name]);
  return one(
    "INSERT INTO app.notifications(tenant_id,user_id,kind,lead_id,subject) VALUES ($1,$2,'lead_assigned',$3,$4)",
    [tenant, userId, lead, name],
  );
};
const stateOf = async (id: string): Promise<{ state: string; note: string | null }> =>
  (await pool.query("SELECT push_state AS state, push_note AS note FROM app.notifications WHERE id=$1", [id]))
    .rows[0] as { state: string; note: string | null };
const devicesLeft = async (): Promise<string[]> =>
  (
    await pool.query(
      "SELECT endpoint FROM app.push_subscriptions WHERE endpoint LIKE '%worker-test-%' ORDER BY endpoint",
    )
  ).rows.map((r) => (r.endpoint as string).split("worker-test-")[1] ?? "");

function setup(provider: PushProvider = createMockPushProvider()) {
  const deps: Deps = { db, push: { provider, publicUrl: "https://designos.example.test" } };
  return { deps, sweep: () => dispatch(deps, "notification-pushes", {}) };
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
  // Whatever other tests left waiting, and the browsers of earlier tests here, are out of the way.
  await pool.query(
    "UPDATE app.notifications SET push_state='skipped', push_note='test' WHERE push_state IN ('pending','sending')",
  );
  await pool.query("DELETE FROM app.push_subscriptions WHERE endpoint LIKE '%worker-test-%'");
});

afterAll(async () => {
  await pool.query("DELETE FROM app.push_subscriptions WHERE endpoint LIKE '%worker-test-%'");
  await db.close();
  await pool.end();
});

describe("notification-pushes", () => {
  it("is scheduled, checks its payload, and does nothing while web push is off", async () => {
    expect(RECURRING_JOBS.map((j) => j.name)).toContain("notification-pushes");
    await expect(dispatch({ db }, "notification-pushes", { batch: 500 })).rejects.toBeInstanceOf(
      InvalidJobError,
    );
    await device(blacker, blackerAdmin, "off");
    const id = await waiting(blacker, blackerAdmin, "Off Lead");
    expect(await dispatch({ db }, "notification-pushes", {})).toEqual({
      tenants: 0,
      sent: 0,
      failed: 0,
      forgotten: 0,
    });
    expect(await dispatch({ db, push: null }, "notification-pushes", {})).toMatchObject({ sent: 0 });
    expect(await stateOf(id)).toEqual({ state: "pending", note: null });
  });

  it("pushes to every browser of the reader, in their language, with a link to open", async () => {
    await device(blacker, blackerAdmin, "laptop");
    await device(blacker, blackerAdmin, "phone");
    await device(uae, uaeAdmin, "desk");
    const a = await waiting(blacker, blackerAdmin, "Anitha Kumar");
    const b = await waiting(uae, uaeAdmin, "Noor Al Hashimi");
    const nobody = await waiting(uae, blackerAdmin, "Not A Member").catch(() => null); // not a member there
    expect(nobody).toBeNull();
    const mock = createMockPushProvider();
    const { sweep } = setup(mock);
    expect(await sweep()).toMatchObject({ sent: 2, failed: 0, forgotten: 0 });

    const toBlacker = mock.sent.filter((s) => s.message.title.includes("Anitha Kumar"));
    expect(toBlacker.map((s) => s.to.endpoint).sort()).toEqual([endpoint("laptop"), endpoint("phone")]);
    expect(toBlacker[0]?.message).toMatchObject({
      title: "A lead was given to you: Anitha Kumar",
      body: "Anitha Kumar is now your lead.",
      tag: a,
    });
    expect(toBlacker[0]?.message.url).toMatch(
      /^https:\/\/designos\.example\.test\/t\/blacker\/leads\/[0-9a-f-]{36}$/,
    );
    expect(toBlacker[0]?.to).toMatchObject({ p256dh: "k".repeat(87), auth: "s".repeat(22) });
    // Test Interiors works in Arabic.
    const toUae = mock.sent.find((s) => s.to.endpoint === endpoint("desk"));
    expect(toUae?.message.title).toBe("تم إسناد عميل محتمل إليك: Noor Al Hashimi");
    expect(toUae?.message.url).toContain("/t/test-interiors/leads/");

    expect(await stateOf(a)).toEqual({ state: "sent", note: null });
    expect(await stateOf(b)).toEqual({ state: "sent", note: null });
    expect(await sweep()).toMatchObject({ sent: 0 }); // nothing is pushed twice
    expect(mock.sent).toHaveLength(3);
  });

  it("forgets a browser whose subscription is gone, and still counts the push when another took it", async () => {
    await device(blacker, blackerAdmin, "gone");
    await device(blacker, blackerAdmin, "works");
    const id = await waiting(blacker, blackerAdmin, "Half Lead");
    const taken: string[] = [];
    const provider: PushProvider = {
      kind: "mock",
      publicKey: "x",
      send: (to) => {
        if (to.endpoint === endpoint("gone")) return Promise.reject(new PushError("unsubscribed", "gone"));
        taken.push(to.endpoint);
        return Promise.resolve();
      },
    };
    expect(await setup(provider).sweep()).toMatchObject({ sent: 1, failed: 0, forgotten: 1 });
    expect(taken).toEqual([endpoint("works")]);
    expect(await stateOf(id)).toEqual({ state: "sent", note: null });
    expect(await devicesLeft()).toEqual(["works"]);
  });

  it("gives up when no browser took it, keeping the ones that may work next time", async () => {
    await device(blacker, blackerAdmin, "asleep");
    const down = await waiting(blacker, blackerAdmin, "Down Lead");
    const mock = createMockPushProvider();
    mock.failWith = "unavailable";
    expect(await setup(mock).sweep()).toMatchObject({ sent: 0, failed: 1, forgotten: 0 });
    expect(await stateOf(down)).toEqual({ state: "failed", note: "unavailable" });
    expect(await devicesLeft()).toEqual(["asleep"]);
    // Tried once: the next sweep does not come back to it.
    mock.failWith = null;
    expect(await setup(mock).sweep()).toMatchObject({ sent: 0, failed: 0 });

    const lost = await waiting(blacker, blackerAdmin, "Lost Lead");
    mock.failWith = "gone";
    expect(await setup(mock).sweep()).toMatchObject({ sent: 0, failed: 1, forgotten: 1 });
    expect(await stateOf(lost)).toEqual({ state: "failed", note: "gone" });
    expect(await devicesLeft()).toEqual([]);

    // With no browser subscribed, the notification is simply not for pushing.
    const none = await waiting(blacker, blackerAdmin, "No Device Lead");
    mock.failWith = null;
    expect(await setup(mock).sweep()).toMatchObject({ sent: 0, failed: 0 });
    expect(await stateOf(none)).toEqual({ state: "skipped", note: "no_device" });
  });
});
