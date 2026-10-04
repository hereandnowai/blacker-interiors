import "reflect-metadata";
import { METHOD_METADATA } from "@nestjs/common/constants.js";
import { DiscoveryModule, DiscoveryService, Reflector } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { seed } from "@designos/db";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IS_PUBLIC, MEMBER_ONLY, PERMISSIONS_KEY, type PrincipalResolver } from "../src/auth/access.js";
import { configureApp } from "../src/bootstrap.js";
import { buildOpenApi } from "../src/openapi.js";
import { PRINCIPAL_RESOLVER } from "../src/tokens.js";
import { urls } from "./env.js";

const PLATFORM = "designos.example.test";
const users = new Map<string, string>();
const platformPool = new pg.Pool({ connectionString: urls.platform, max: 2 });
let app: NestExpressApplication;

const fakeResolver: PrincipalResolver = {
  resolve: (req) => {
    const email = req.header("x-test-user");
    const id = email ? users.get(email) : undefined;
    return Promise.resolve(email && id ? { userId: id, email } : null);
  },
};

const as = (email: string) => ({ "x-test-user": email });
const admin = as("admin@blacker.example");
const designer = as("designer@blacker.example");
const uaeAdmin = as("admin@test-interiors.example");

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
  });
  await seed(urls.platform);
  for (const r of (await platformPool.query("SELECT id, email FROM platform.users")).rows)
    users.set(r.email as string, r.id as string);

  const { AppModule } = await import("../src/app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] })
    .overrideProvider(PRINCIPAL_RESOLVER)
    .useValue(fakeResolver)
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
  await platformPool.end();
});

const http = () => request(app.getHttpServer());

describe("route policy (default-deny)", () => {
  it("gives every route an explicit access policy", () => {
    const discovery = app.get(DiscoveryService);
    const reflector = app.get(Reflector);
    const missing: string[] = [];
    let routes = 0;
    for (const w of discovery.getControllers()) {
      const proto = Object.getPrototypeOf(w.instance) as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== "function" || Reflect.getMetadata(METHOD_METADATA, handler) === undefined)
          continue;
        routes += 1;
        const targets = [handler, w.metatype as object];
        const ok = [IS_PUBLIC, PERMISSIONS_KEY, MEMBER_ONLY].some(
          (k) => reflector.getAllAndOverride(k, targets as never) !== undefined,
        );
        if (!ok) missing.push(`${String(w.metatype?.name)}.${name}`);
      }
    }
    expect(routes).toBeGreaterThanOrEqual(7);
    expect(missing).toEqual([]);
  });
});

describe("host and tenant resolution (PRD 12.3)", () => {
  it("serves health from any host without a tenant", async () => {
    await http().get("/healthz").set("Host", "anything.invalid").expect(200, { status: "ok" });
    const ready = await http().get("/readyz").set("Host", "anything.invalid").expect(200);
    expect(ready.body.checks).toEqual({ database: "ok", valkey: "ok" });
  });

  it("resolves /t/<slug> on the platform host and strips the prefix", async () => {
    const res = await http().get("/t/blacker/me").set("Host", PLATFORM).set(admin).expect(200);
    expect(res.body.tenant).toMatchObject({ slug: "blacker", source: "path" });
    expect(res.body.role).toBe("owner_admin");
    expect(res.headers["x-request-id"]).toMatch(/[\w-]{8,}/);
  });

  it("returns 404 for unknown slugs, unknown hosts, the auth host and the customer fallback origin", async () => {
    await http().get("/t/ghost/me").set("Host", PLATFORM).set(admin).expect(404);
    await http().get("/me").set("Host", "unknown.example.org").set(admin).expect(404);
    await http().get("/t/blacker/me").set("Host", "designos-auth.example.test").set(admin).expect(404);
    await http().get("/me").set("Host", "customers.example.test").set(admin).expect(404);
  });

  it("resolves only verified, active custom hostnames and ignores X-Forwarded-Host", async () => {
    const t = (await platformPool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0]
      .id as string;
    await platformPool.query(
      "INSERT INTO platform.custom_hostnames(tenant_id,hostname,status,ssl_status) VALUES ($1,'design.blacker.example','active','active'),($1,'pending.blacker.example','pending','pending')",
      [t],
    );
    const ok = await http().get("/me").set("Host", "design.blacker.example").set(admin).expect(200);
    expect(ok.body.tenant).toMatchObject({ slug: "blacker", source: "host" });
    await http().get("/me").set("Host", "pending.blacker.example").set(admin).expect(404);
    await http()
      .get("/me")
      .set("Host", "unknown.example.org")
      .set("X-Forwarded-Host", "design.blacker.example")
      .set(admin)
      .expect(404);
    // /t/<other> on a custom hostname must not switch tenant
    await http().get("/t/test-interiors/me").set("Host", "design.blacker.example").set(admin).expect(404);
  });
});

describe("authentication, RBAC and tenant fences", () => {
  it("requires authentication", async () => {
    const res = await http().get("/t/blacker/tenant").set("Host", PLATFORM).expect(401);
    expect(res.body.error).toMatchObject({ code: "unauthenticated" });
    expect(res.body.error.requestId).toBeTruthy();
  });

  it("needs a tenant for tenant routes", async () => {
    const res = await http().get("/me").set("Host", PLATFORM).set(admin).expect(403);
    expect(res.body.error.code).toBe("tenant_required");
  });

  it("returns the tenant profile with locale, currency and units per tenant", async () => {
    const a = await http().get("/t/blacker/tenant").set("Host", PLATFORM).set(admin).expect(200);
    expect(a.body).toMatchObject({
      slug: "blacker",
      baseCurrency: "INR",
      defaultLocale: "en",
      lengthUnit: "ft",
      areaUnit: "sqft",
      region: "IN",
      aiEnabled: true,
    });
    const b = await http().get("/t/test-interiors/tenant").set("Host", PLATFORM).set(uaeAdmin).expect(200);
    expect(b.body).toMatchObject({
      slug: "test-interiors",
      baseCurrency: "AED",
      defaultLocale: "ar",
      lengthUnit: "m",
      areaUnit: "sqm",
      region: "AE",
      aiEnabled: false,
    });
  });

  it("refuses a member of one tenant in another tenant", async () => {
    const res = await http().get("/t/test-interiors/tenant").set("Host", PLATFORM).set(admin).expect(403);
    expect(res.body.error.code).toBe("not_a_member");
  });

  it("enforces permissions from the database", async () => {
    await http().get("/t/blacker/tenant").set("Host", PLATFORM).set(designer).expect(200);
    const res = await http()
      .put("/t/blacker/settings/theme.color")
      .set("Host", PLATFORM)
      .set(designer)
      .send({ value: "teal" })
      .expect(403);
    expect(res.body.error).toMatchObject({
      code: "missing_permission",
      details: { missing: ["tenant.settings.update"] },
    });
    await http().get("/t/blacker/audit-events").set("Host", PLATFORM).set(designer).expect(403);
  });
});

describe("audit and validation", () => {
  it("writes exactly one audit event, atomically, for a mutation", async () => {
    const res = await http()
      .put("/t/blacker/settings/theme.color")
      .set("Host", PLATFORM)
      .set(admin)
      .send({ value: { primary: "#0a7" } })
      .expect(200);
    expect(res.body.key).toBe("theme.color");
    const rows = (
      await platformPool.query(
        "SELECT * FROM app.audit_events WHERE entity_type='tenant_setting' AND entity_id=$1",
        [res.body.id],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "PUT /settings/:key",
      actor_kind: "user",
      actor_user_id: users.get("admin@blacker.example"),
    });
    expect(rows[0].request_id).toBeTruthy();
    const value = (await platformPool.query("SELECT value FROM app.tenant_settings WHERE key='theme.color'"))
      .rows[0].value;
    expect(value).toEqual({ primary: "#0a7" });
  });

  it("writes neither the change nor an audit event when validation fails", async () => {
    const before = (await platformPool.query("SELECT count(*)::int AS n FROM app.audit_events")).rows[0]
      .n as number;
    const res = await http()
      .put("/t/blacker/settings/Bad%20Key")
      .set("Host", PLATFORM)
      .set(admin)
      .send({ value: 1 })
      .expect(400);
    expect(res.body.error.code).toBe("validation_failed");
    await http()
      .put("/t/blacker/settings/ok.key")
      .set("Host", PLATFORM)
      .set(admin)
      .send({ value: 1, extra: true })
      .expect(400);
    const after = (await platformPool.query("SELECT count(*)::int AS n FROM app.audit_events")).rows[0]
      .n as number;
    expect(after).toBe(before);
  });

  it("lists, filters and paginates audit events per tenant", async () => {
    for (let i = 0; i < 3; i += 1) {
      await http()
        .put(`/t/blacker/settings/page.${String(i)}`)
        .set("Host", PLATFORM)
        .set(admin)
        .send({ value: i })
        .expect(200);
    }
    const first = await http()
      .get("/t/blacker/audit-events?limit=2&entityType=tenant_setting")
      .set("Host", PLATFORM)
      .set(admin)
      .expect(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await http()
      .get(
        `/t/blacker/audit-events?limit=50&entityType=tenant_setting&cursor=${String(first.body.nextCursor)}`,
      )
      .set("Host", PLATFORM)
      .set(admin)
      .expect(200);
    const ids = new Set([...first.body.items, ...second.body.items].map((i: { id: string }) => i.id));
    expect(ids.size).toBe(Number(first.body.items.length) + Number(second.body.items.length));
    await http().get("/t/blacker/audit-events?cursor=garbage").set("Host", PLATFORM).set(admin).expect(400);
    const other = await http()
      .get("/t/test-interiors/audit-events")
      .set("Host", PLATFORM)
      .set(uaeAdmin)
      .expect(200);
    expect(other.body.items).toEqual([]);
  });

  it("lists roles with permissions", async () => {
    const res = await http().get("/t/blacker/roles").set("Host", PLATFORM).set(admin).expect(200);
    expect(res.body.items.map((r: { key: string }) => r.key)).toContain("owner_admin");
  });
});

describe("OpenAPI", () => {
  it("builds an OpenAPI 3.1 document describing every route", () => {
    const doc = buildOpenApi(app) as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        "/healthz",
        "/readyz",
        "/me",
        "/tenant",
        "/roles",
        "/settings/{key}",
        "/audit-events",
      ]),
    );
  });
});
