import type { RateLimiter } from "../src/public/rate-limiter.js";
import { RATE_LIMITER } from "../src/tokens.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const RUN = String(Date.now()).slice(-6);
const ADMIN = "admin@blacker.example";
const DESIGNER = `portal-designer-${RUN}@blacker.example`;
const OTHER_HOST = "localhost";
const limiter: RateLimiter = { hit: () => Promise.resolve(true), once: () => Promise.resolve(true) };

const staff = (method: "get" | "post" | "delete", path: string, email = ADMIN, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const portal = (
  method: "get" | "post" | "delete",
  path: string,
  o: { secret?: string; host?: string; tenant?: string } = {},
) => {
  const req = h
    .http()
    [method](`/t/${o.tenant ?? "blacker"}/public/portal${path}`)
    .set("Host", o.host ?? PLATFORM)
    .set("x-client-ip", "203.0.113.40");
  return o.secret ? req.set("x-portal-session", o.secret) : req;
};
const newClient = async (name: string): Promise<string> =>
  (await staff("post", "/clients").send({ name, phone: "98765 12345" }).expect(201)).body.id as string;
const newLink = async (clientId: string): Promise<string> =>
  (await staff("post", `/clients/${clientId}/portal-links`).send().expect(201)).body.token as string;
const signIn = async (clientId: string): Promise<string> => {
  const token = await newLink(clientId);
  return (await portal("post", "/sessions").send({ token }).expect(201)).body.secret as string;
};

let tenantId = "";
let asha = "";
let ravi = "";

beforeAll(async () => {
  h = await startApp({
    env: { EXTRA_PLATFORM_HOSTS: OTHER_HOST },
    configure: (b) => b.overrideProvider(RATE_LIMITER).useValue(limiter),
  });
  tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  asha = await newClient(`Asha Portal ${RUN}`);
  ravi = await newClient(`Ravi Portal ${RUN}`);
  for (const [client, name] of [
    [asha, `Asha's flat ${RUN}`],
    [ravi, `Ravi's villa ${RUN}`],
  ] as const)
    await h.pool.query("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
      tenantId,
      name,
      client,
    ]);
});

afterAll(async () => {
  await h.close();
});

describe("staff let a client into the portal", () => {
  it("makes a link that is handed out once, and says how the client stands", async () => {
    expect((await staff("get", `/clients/${asha}/portal`).expect(200)).body).toEqual({
      sessions: 0,
      lastSeenAt: null,
      openLinks: 0,
    });
    const made = await staff("post", `/clients/${asha}/portal-links`).send().expect(201);
    expect(made.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Good for three days.
    const hours = (new Date(made.body.expiresAt as string).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71);
    expect(hours).toBeLessThan(73);
    expect((await staff("get", `/clients/${asha}/portal`).expect(200)).body.openLinks).toBe(1);
    // The secret itself is kept nowhere: not with the link, and not in the audit log.
    const kept = await h.pool.query(
      "SELECT token_hash, subject, purpose, host FROM app.magic_links WHERE subject = $1",
      [`client:${asha}`],
    );
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]).toMatchObject({ purpose: "portal_login", host: PLATFORM });
    expect(kept.rows[0].token_hash).not.toContain(made.body.token);
    const audit = await h.pool.query(
      "SELECT action, after FROM app.audit_events WHERE entity_type = 'client' AND entity_id = $1 AND action LIKE 'POST %portal-links'",
      [asha],
    );
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0])).not.toContain(made.body.token);
  });

  it("is only for someone who may change clients, and only for a client of this workspace", async () => {
    await staff("post", `/clients/${asha}/portal-links`, DESIGNER).send().expect(403);
    await staff("post", `/clients/${asha}/portal-links`, "admin@test-interiors.example", "test-interiors")
      .send()
      .expect(404);
    await staff("get", `/clients/${asha}/portal`, "admin@test-interiors.example", "test-interiors").expect(
      404,
    );
  });
});

describe("a client comes in by the link", () => {
  let secret = "";

  it("is told whose page it is before signing in, and nothing more", async () => {
    expect((await portal("get", "/workspace").expect(200)).body).toEqual({ name: "Blacker Interiors" });
  });

  it("signs in once with it, and sees their own projects and nobody else's", async () => {
    const token = await newLink(asha);
    const res = await portal("post", "/sessions").send({ token }).expect(201);
    secret = res.body.secret as string;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const days = (new Date(res.body.expiresAt as string).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    const me = (await portal("get", "/me", { secret }).expect(200)).body;
    expect(me.workspace).toEqual({ name: "Blacker Interiors" });
    expect(me.client).toEqual({ name: `Asha Portal ${RUN}` });
    expect(me.projects.map((p: { name: string }) => p.name)).toEqual([`Asha's flat ${RUN}`]);

    // Written down as the client's own doing, and the secret is not kept as it is.
    const audit = await h.pool.query(
      "SELECT actor_kind FROM app.audit_events WHERE action = 'portal.signed_in' AND entity_id = $1",
      [asha],
    );
    expect(audit.rows).toEqual([{ actor_kind: "client" }]);
    const kept = await h.pool.query("SELECT token_hash FROM app.portal_sessions WHERE client_id = $1", [
      asha,
    ]);
    expect(kept.rows[0].token_hash).not.toContain(secret);
    expect((await staff("get", `/clients/${asha}/portal`).expect(200)).body).toMatchObject({ sessions: 1 });

    // The link is spent.
    const again = await portal("post", "/sessions").send({ token }).expect(401);
    expect(again.body.error.code).toBe("portal_link_not_good");
  });

  it("is refused without a session, with a wrong one, on another address and in another workspace", async () => {
    for (const o of [
      {},
      { secret: "x".repeat(43) },
      { secret: "short" },
      { secret, host: OTHER_HOST },
      { secret, tenant: "test-interiors" },
    ]) {
      const res = await portal("get", "/me", o).expect(401);
      expect(res.body.error.code).toBe("portal_signed_out");
    }
    await portal("get", "/me", { secret }).expect(200);
  });

  it("refuses a link that is made up, too old, or opened on another address, which also spends it", async () => {
    await portal("post", "/sessions").send({ token: "nonsense" }).expect(400);
    await portal("post", "/sessions")
      .send({ token: "a".repeat(43) })
      .expect(401);

    const late = await newLink(ravi);
    await h.pool.query(
      "UPDATE app.magic_links SET expires_at = now() - interval '1 minute' WHERE subject = $1 AND consumed_at IS NULL",
      [`client:${ravi}`],
    );
    await portal("post", "/sessions").send({ token: late }).expect(401);

    const relayed = await newLink(ravi);
    await portal("post", "/sessions", { host: OTHER_HOST }).send({ token: relayed }).expect(401);
    await portal("post", "/sessions").send({ token: relayed }).expect(401);
    // A link of this workspace is nothing to another one.
    const elsewhere = await newLink(ravi);
    await portal("post", "/sessions", { tenant: "test-interiors" }).send({ token: elsewhere }).expect(401);
    expect(
      (await h.pool.query("SELECT count(*)::int AS n FROM app.portal_sessions WHERE client_id = $1", [ravi]))
        .rows[0].n,
    ).toBe(0);
  });

  it("signs out, and the session is over for good", async () => {
    await portal("delete", "/sessions/current", { secret }).expect(204);
    await portal("get", "/me", { secret }).expect(401);
    await portal("delete", "/sessions/current", { secret }).expect(204);
    await portal("delete", "/sessions/current").expect(204);
  });
});

describe("staff end a client's access", () => {
  it("ends every session and spoils the links that were not used yet", async () => {
    const one = await signIn(ravi);
    const two = await signIn(ravi);
    const unused = await newLink(ravi);
    const ashas = await signIn(asha);
    await staff("delete", `/clients/${ravi}/portal-sessions`, DESIGNER).expect(403);
    expect((await staff("delete", `/clients/${ravi}/portal-sessions`).expect(200)).body).toEqual({
      ended: 2,
    });
    await portal("get", "/me", { secret: one }).expect(401);
    await portal("get", "/me", { secret: two }).expect(401);
    await portal("post", "/sessions").send({ token: unused }).expect(401);
    expect((await staff("get", `/clients/${ravi}/portal`).expect(200)).body).toMatchObject({
      sessions: 0,
      openLinks: 0,
    });
    // Another client's session is not touched.
    expect((await portal("get", "/me", { secret: ashas }).expect(200)).body.client.name).toBe(
      `Asha Portal ${RUN}`,
    );
  });

  it("a session that has run out is over", async () => {
    const secret = await signIn(ravi);
    await h.pool.query(
      "UPDATE app.portal_sessions SET expires_at = now() - interval '1 minute' WHERE client_id = $1 AND revoked_at IS NULL",
      [ravi],
    );
    await portal("get", "/me", { secret }).expect(401);
  });
});
