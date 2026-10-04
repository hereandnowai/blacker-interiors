import "reflect-metadata";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { seed } from "@designos/db";
import { SignJWT, generateKeyPair } from "jose";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configureApp } from "../src/bootstrap.js";
import { urls } from "./env.js";

/**
 * End to end against a real Keycloak (docker compose auth.yml or infra/scripts/keycloak-native-dev.sh).
 * Locally the suite skips when Keycloak is unreachable; CI sets REQUIRE_KEYCLOAK=1 so a missing Keycloak fails the build.
 */
const KC = process.env.KEYCLOAK_URL ?? "http://127.0.0.1:58080";
const REALM = `${KC}/realms/designos`;
// Keycloak advertises its public hostname (KC_HOSTNAME), so tokens carry that issuer even when fetched via 127.0.0.1.
const ISSUER = process.env.KEYCLOAK_PUBLIC_ISSUER ?? "http://localhost:58080/realms/designos";
const PASSWORD = "Dev-only-Passw0rd!";
const PLATFORM = "designos.example.test";

async function keycloakUp(): Promise<boolean> {
  try {
    return (await fetch(`${REALM}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(3000) }))
      .ok;
  } catch {
    return false;
  }
}
const up = await keycloakUp();
if (!up && process.env.REQUIRE_KEYCLOAK === "1")
  throw new Error(`REQUIRE_KEYCLOAK=1 but ${KC} is unreachable`);

async function token(username: string, password = PASSWORD): Promise<string> {
  const res = await fetch(`${REALM}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "designos-cli", username, password }),
  });
  if (!res.ok) throw new Error(`token request failed for ${username}: ${String(res.status)}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function adminToken(): Promise<string> {
  const res = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KC_BOOTSTRAP_ADMIN_USERNAME ?? "kcadmin",
      password: process.env.KC_BOOTSTRAP_ADMIN_PASSWORD ?? "dev-kcadmin-pw",
    }),
  });
  return ((await res.json()) as { access_token: string }).access_token;
}

const platformPool = new pg.Pool({ connectionString: urls.platform, max: 2 });
let app: NestExpressApplication;
const http = () => request(app.getHttpServer());
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe.skipIf(!up)("API with real Keycloak tokens", () => {
  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: "test",
      PLATFORM_BASE_DOMAIN: "example.test",
      DATABASE_URL_APP: urls.app,
      DATABASE_URL_PLATFORM: urls.platform,
      VALKEY_URL: urls.valkey,
      S3_ENDPOINT: "http://127.0.0.1:1",
      S3_BUCKET: "x",
      S3_ACCESS_KEY_ID: "x",
      S3_SECRET_ACCESS_KEY: "x",
      TENANT_CACHE_TTL_SECONDS: "0",
      LOG_LEVEL: "silent",
      KEYCLOAK_ISSUER: ISSUER,
      KEYCLOAK_JWKS_URI: `${REALM}/protocol/openid-connect/certs`,
      KEYCLOAK_ALLOWED_AZP: "designos-cli",
    });
    await seed(urls.platform);
    await platformPool.query("UPDATE platform.users SET keycloak_sub = NULL WHERE email LIKE '%.example'");
    // The browser suite enrols TOTP for the admin accounts; direct grant then demands a code. Start from a known state.
    const adminTok = await adminToken();
    for (const email of ["admin@blacker.example", "admin@test-interiors.example", "super@designos.example"]) {
      const users = (await (
        await fetch(`${KC}/admin/realms/designos/users?email=${encodeURIComponent(email)}&exact=true`, {
          headers: { Authorization: `Bearer ${adminTok}` },
        })
      ).json()) as { id: string }[];
      const id = users[0]?.id;
      if (!id) continue;
      const creds = (await (
        await fetch(`${KC}/admin/realms/designos/users/${id}/credentials`, {
          headers: { Authorization: `Bearer ${adminTok}` },
        })
      ).json()) as { id: string; type: string }[];
      for (const c of creds.filter((x) => x.type === "otp")) {
        await fetch(`${KC}/admin/realms/designos/users/${id}/credentials/${c.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminTok}` },
        });
      }
    }
    const { AppModule } = await import("../src/app.module.js");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await platformPool.end();
  });

  it("authenticates a designer, links the Keycloak subject on first login and applies the role from the database", async () => {
    const t = await token("designer@blacker.example");
    const res = await http().get("/t/blacker/me").set("Host", PLATFORM).set(bearer(t)).expect(200);
    expect(res.body).toMatchObject({
      email: "designer@blacker.example",
      role: "designer",
      tenant: { slug: "blacker" },
    });
    expect(res.body.permissions).toContain("tenant.settings.read");
    expect(res.body.permissions).not.toContain("tenant.settings.update");
    const sub = JSON.parse(Buffer.from(t.split(".")[1] ?? "", "base64url").toString("utf8")).sub as string;
    expect(
      (
        await platformPool.query(
          "SELECT keycloak_sub FROM platform.users WHERE email='designer@blacker.example'",
        )
      ).rows[0].keycloak_sub,
    ).toBe(sub);
    await http().get("/t/blacker/me").set("Host", PLATFORM).set(bearer(t)).expect(200); // second login resolves by subject
    await http()
      .put("/t/blacker/settings/theme.accent")
      .set("Host", PLATFORM)
      .set(bearer(t))
      .send({ value: "x" })
      .expect(403);
  });

  it("lets the tenant admin mutate and records the Keycloak user as the audit actor", async () => {
    const t = await token("admin@blacker.example");
    const put = await http()
      .put("/t/blacker/settings/theme.accent")
      .set("Host", PLATFORM)
      .set(bearer(t))
      .send({ value: "#0a7" })
      .expect(200);
    const adminId = (
      await platformPool.query("SELECT id FROM platform.users WHERE email='admin@blacker.example'")
    ).rows[0].id as string;
    const audit = await platformPool.query(
      "SELECT actor_user_id, actor_kind FROM app.audit_events WHERE entity_id=$1",
      [put.body.id],
    );
    expect(audit.rows).toEqual([{ actor_user_id: adminId, actor_kind: "user" }]);
  });

  it("keeps tenants apart: an admin of one tenant is a stranger in another", async () => {
    const uae = await token("admin@test-interiors.example");
    await http().get("/t/test-interiors/tenant").set("Host", PLATFORM).set(bearer(uae)).expect(200);
    const res = await http().get("/t/blacker/tenant").set("Host", PLATFORM).set(bearer(uae)).expect(403);
    expect(res.body.error.code).toBe("not_a_member");
  });

  it("treats a platform super admin without a membership as a non-member of tenants", async () => {
    const t = await token("super@designos.example");
    expect(
      (await http().get("/t/blacker/me").set("Host", PLATFORM).set(bearer(t)).expect(403)).body.error.code,
    ).toBe("not_a_member");
  });

  it("rejects missing, malformed and foreign tokens with 401", async () => {
    await http().get("/t/blacker/me").set("Host", PLATFORM).expect(401);
    await http()
      .get("/t/blacker/me")
      .set("Host", PLATFORM)
      .set({ Authorization: "Bearer not.a.jwt" })
      .expect(401);
    await http().get("/t/blacker/me").set("Host", PLATFORM).set({ Authorization: "Basic abc" }).expect(401);

    // Well-formed token signed with a key Keycloak does not publish.
    const { privateKey } = await generateKeyPair("RS256");
    const forged = await new SignJWT({
      email: "admin@blacker.example",
      email_verified: true,
      azp: "designos-cli",
    })
      .setProtectedHeader({ alg: "RS256", kid: "forged" })
      .setSubject("forged-sub")
      .setIssuer(ISSUER)
      .setAudience("designos-api")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await http().get("/t/blacker/me").set("Host", PLATFORM).set(bearer(forged)).expect(401);
  });

  it("returns 401 for a valid Keycloak login that has no provisioned account (no implicit sign-up)", async () => {
    const admin = await adminToken();
    const existing = (await (
      await fetch(`${KC}/admin/realms/designos/users?username=ghost@blacker.example&exact=true`, {
        headers: { Authorization: `Bearer ${admin}` },
      })
    ).json()) as { id: string }[];
    for (const u of existing)
      await fetch(`${KC}/admin/realms/designos/users/${u.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${admin}` },
      });
    const create = await fetch(`${KC}/admin/realms/designos/users`, {
      method: "POST",
      headers: { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "ghost@blacker.example",
        email: "ghost@blacker.example",
        firstName: "Ghost",
        lastName: "User",
        emailVerified: true,
        enabled: true,
        credentials: [{ type: "password", value: PASSWORD, temporary: false }],
      }),
    });
    expect(create.status).toBe(201);
    const t = await token("ghost@blacker.example");
    await http().get("/t/blacker/me").set("Host", PLATFORM).set(bearer(t)).expect(401);
    expect(
      (
        await platformPool.query(
          "SELECT count(*)::int AS n FROM platform.users WHERE email='ghost@blacker.example'",
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it("rejects a token whose authorised party is not allowed (production trusts designos-web only)", async () => {
    const original = process.env.KEYCLOAK_ALLOWED_AZP;
    process.env.KEYCLOAK_ALLOWED_AZP = "designos-web";
    const { AppModule } = await import("../src/app.module.js");
    const strict = (
      await Test.createTestingModule({ imports: [AppModule] }).compile()
    ).createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(strict);
    await strict.init();
    try {
      const t = await token("designer@blacker.example"); // issued to designos-cli
      await request(strict.getHttpServer())
        .get("/t/blacker/me")
        .set("Host", PLATFORM)
        .set(bearer(t))
        .expect(401);
    } finally {
      await strict.close();
      process.env.KEYCLOAK_ALLOWED_AZP = original ?? "designos-cli";
    }
  });
});
