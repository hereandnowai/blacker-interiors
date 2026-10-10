import "reflect-metadata";
import { METHOD_METADATA } from "@nestjs/common/constants.js";
import { DiscoveryModule, DiscoveryService, Reflector } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { seed } from "@designos/db";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AI_WORKER_ONLY,
  AUTHENTICATED_ONLY,
  IS_PUBLIC,
  MEMBER_ONLY,
  PERMISSIONS_KEY,
  PLATFORM_ONLY,
  type PrincipalResolver,
} from "../src/auth/access.js";
import { configureApp } from "../src/bootstrap.js";
import { buildOpenApi } from "../src/openapi.js";
import { PRINCIPAL_RESOLVER } from "../src/tokens.js";
import { urls } from "./env.js";

const PLATFORM = "designos.example.test";
const users = new Map<string, string>();
const platformPool = new pg.Pool({ connectionString: urls.platform, max: 2 });
let app: NestExpressApplication;

const fakeResolver: PrincipalResolver = {
  resolve: async (req) => {
    const email = req.header("x-test-user");
    const id = email ? users.get(email) : undefined;
    if (!email || !id) return null;
    const role = (await platformPool.query("SELECT platform.platform_role_of($1) AS r", [id])).rows[0].r as
      "super_admin" | "support_agent" | null;
    return { userId: id, email, ...(role ? { platformRole: role } : {}) };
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
        const ok = [
          IS_PUBLIC,
          PERMISSIONS_KEY,
          MEMBER_ONLY,
          AUTHENTICATED_ONLY,
          PLATFORM_ONLY,
          AI_WORKER_ONLY,
        ].some((k) => reflector.getAllAndOverride(k, targets as never) !== undefined);
        if (!ok) missing.push(`${String(w.metatype?.name)}.${name}`);
      }
    }
    expect(routes).toBeGreaterThanOrEqual(14);
    expect(missing).toEqual([]);
  });

  it("has no address for the AI worker on a server where no worker token is set", async () => {
    // This app was started without AI_WORKER_TOKEN: whatever is shown, there is nothing there.
    for (const shown of ["", "x".repeat(40), "undefined"])
      await http()
        .post("/internal/ai/claim")
        .set("Host", PLATFORM)
        .set("Authorization", `Bearer ${shown}`)
        .expect(404);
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
      .get("/t/test-interiors/audit-events?entityType=tenant_setting")
      .set("Host", PLATFORM)
      .set(uaeAdmin)
      .expect(200);
    expect(other.body.items).toEqual([]); // none of Blacker's settings events (other suites may write other kinds here)
  });

  it("lists roles with permissions", async () => {
    const res = await http().get("/t/blacker/roles").set("Host", PLATFORM).set(admin).expect(200);
    expect(res.body.items.map((r: { key: string }) => r.key)).toContain("owner_admin");
  });
});

describe("tenant switcher and platform administration", () => {
  const superAdmin = as("super@designos.example");

  it("lists only the signed-in user's own tenants, without a tenant context", async () => {
    const res = await http().get("/me/tenants").set("Host", PLATFORM).set(admin).expect(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({ slug: "blacker", role: "owner_admin", defaultLocale: "en" }),
    ]);
    const uae = await http().get("/me/tenants").set("Host", PLATFORM).set(uaeAdmin).expect(200);
    expect(uae.body.items.map((t: { slug: string }) => t.slug)).toEqual(["test-interiors"]);
    const stranger = await http().get("/me/tenants").set("Host", PLATFORM).set(superAdmin).expect(200);
    expect(stranger.body.items).toEqual([]);
    await http().get("/me/tenants").set("Host", PLATFORM).expect(401);
  });

  it("returns the caller's profile including the platform role", async () => {
    const sa = await http().get("/me/profile").set("Host", PLATFORM).set(superAdmin).expect(200);
    expect(sa.body).toMatchObject({ email: "super@designos.example", platformRole: "super_admin" });
    const d = await http().get("/me/profile").set("Host", PLATFORM).set(designer).expect(200);
    expect(d.body.platformRole).toBeNull();
    await http().get("/me/profile").set("Host", PLATFORM).expect(401);
  });

  it("serves platform data to the super admin only", async () => {
    const res = await http().get("/platform/tenants").set("Host", PLATFORM).set(superAdmin).expect(200);
    expect(res.body.items.map((t: { slug: string }) => t.slug)).toEqual(
      expect.arrayContaining(["blacker", "test-interiors"]),
    );
    expect(res.body.items.find((t: { slug: string }) => t.slug === "blacker")).toMatchObject({
      baseCurrency: "INR",
      aiEnabled: true,
    });
    const forbidden = await http().get("/platform/tenants").set("Host", PLATFORM).set(admin).expect(403);
    expect(forbidden.body.error.code).toBe("platform_admin_required");
    await http().get("/platform/tenants").set("Host", PLATFORM).expect(401);
  });

  it("exposes feature flags and backup status", async () => {
    await platformPool.query(
      "INSERT INTO platform.feature_flags(key,enabled,description) VALUES ('phase0.demo',true,'demo flag') ON CONFLICT DO NOTHING",
    );
    await platformPool.query(
      "INSERT INTO platform.backup_runs(kind,finished_at,result) VALUES ('restore_test', now(), 'ok')",
    );
    const flags = await http()
      .get("/platform/feature-flags")
      .set("Host", PLATFORM)
      .set(superAdmin)
      .expect(200);
    expect(flags.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "phase0.demo", enabled: true, tenantSlug: null }),
      ]),
    );
    const backups = await http()
      .get("/platform/backup-runs?limit=5")
      .set("Host", PLATFORM)
      .set(superAdmin)
      .expect(200);
    expect(backups.body.latestRestoreTest).toEqual(expect.any(String));
    expect(backups.body.items[0]).toMatchObject({ kind: "restore_test", result: "ok" });
    await http().get("/platform/backup-runs?limit=0").set("Host", PLATFORM).set(superAdmin).expect(400);
  });

  it("hides platform administration from tenant hostnames and tenant paths", async () => {
    const t = (await platformPool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0]
      .id as string;
    await platformPool.query(
      "INSERT INTO platform.custom_hostnames(tenant_id,hostname,status,ssl_status) VALUES ($1,'admin-probe.blacker.example','active','active') ON CONFLICT DO NOTHING",
      [t],
    );
    await http()
      .get("/platform/tenants")
      .set("Host", "admin-probe.blacker.example")
      .set(superAdmin)
      .expect(404);
    await http().get("/t/blacker/platform/tenants").set("Host", PLATFORM).set(superAdmin).expect(404);
  });
});

describe("consent records", () => {
  const V = "2026-10-draft1";
  const body = (over: Record<string, unknown> = {}) => ({
    purpose: "privacy_notice",
    decision: "granted",
    textVersion: V,
    locale: "en",
    ...over,
  });

  it("records a decision, reports it as current, and audits the write", async () => {
    const res = await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body())
      .expect(201);
    expect(res.body.id).toEqual(expect.any(String));
    const mine = await http().get("/t/blacker/consents/mine").set("Host", PLATFORM).set(designer).expect(200);
    expect(mine.body.currentVersions.privacy_notice).toBe(V);
    expect(mine.body.items).toEqual([
      expect.objectContaining({ purpose: "privacy_notice", decision: "granted", current: true }),
    ]);
    const audit = await platformPool.query(
      "SELECT actor_user_id FROM app.audit_events WHERE entity_type='consent' AND entity_id=$1",
      [res.body.id],
    );
    expect(audit.rows).toHaveLength(1);
  });

  it("keeps history and uses the latest decision (withdrawal makes it not current)", async () => {
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ purpose: "marketing_email", decision: "granted" }))
      .expect(201);
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ purpose: "marketing_email", decision: "withdrawn" }))
      .expect(201);
    const mine = await http().get("/t/blacker/consents/mine").set("Host", PLATFORM).set(designer).expect(200);
    const marketing = mine.body.items.find((i: { purpose: string }) => i.purpose === "marketing_email");
    expect(marketing).toMatchObject({ decision: "withdrawn", current: false });
    const rows = await platformPool.query(
      "SELECT count(*)::int AS n FROM app.consents WHERE purpose='marketing_email' AND subject_ref=$1",
      [users.get("designer@blacker.example")],
    );
    expect(rows.rows[0].n).toBe(2); // append-only history
  });

  it("rejects decisions about out-of-date text, unknown purposes, bad locales and misplaced providers", async () => {
    const stale = await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ textVersion: "old" }))
      .expect(400);
    expect(stale.body.error).toMatchObject({ code: "stale_consent_text", details: { current: V } });
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ purpose: "tracking" }))
      .expect(400);
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ locale: "fr" }))
      .expect(400);
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ providers: ["groq"] }))
      .expect(400);
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ extra: true }))
      .expect(400);
    await http()
      .post("/t/blacker/consents")
      .set("Host", PLATFORM)
      .set(designer)
      .send(body({ purpose: "ai_free_tier_data_use", providers: ["groq", "google-ai-studio"] }))
      .expect(201);
  });

  it("limits the full list to consent.read and to the tenant", async () => {
    await http().get("/t/blacker/consents").set("Host", PLATFORM).set(designer).expect(403);
    const list = await http()
      .get("/t/blacker/consents?limit=100")
      .set("Host", PLATFORM)
      .set(admin)
      .expect(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(3);
    // Other test files record consents in this workspace at the same moment (a visitor's, a lead's), so the
    // newest need not be this file's: one of a signed-in user must be among them.
    expect(list.body.items).toContainEqual(expect.objectContaining({ subjectKind: "user", locale: "en" }));
    const filtered = await http()
      .get("/t/blacker/consents?purpose=privacy_notice")
      .set("Host", PLATFORM)
      .set(admin)
      .expect(200);
    expect(filtered.body.items.every((i: { purpose: string }) => i.purpose === "privacy_notice")).toBe(true);
    const other = await http()
      .get("/t/test-interiors/consents")
      .set("Host", PLATFORM)
      .set(uaeAdmin)
      .expect(200);
    // The other workspace sees none of this one's records. (It may have some of its own: other test files
    // record a visitor's consent there.)
    const mine = new Set((list.body.items as { id: string }[]).map((i) => i.id));
    expect((other.body.items as { id: string }[]).filter((i) => mine.has(i.id))).toEqual([]);
    expect(other.body.items).not.toContainEqual(expect.objectContaining({ subjectKind: "user" }));
    await http().get("/t/blacker/consents/mine").set("Host", PLATFORM).expect(401);
    await http().post("/t/blacker/consents").set("Host", PLATFORM).set(uaeAdmin).send(body()).expect(403); // not a member of blacker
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
