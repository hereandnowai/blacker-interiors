import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const base = {
  PLATFORM_BASE_DOMAIN: "example.test",
  DATABASE_URL_APP: "postgresql://app:x@db:5432/designos",
  DATABASE_URL_PLATFORM: "postgresql://platform:x@db:5432/designos",
  VALKEY_URL: "redis://valkey:6379",
  S3_ENDPOINT: "http://seaweedfs:8333",
  S3_BUCKET: "designos",
  S3_ACCESS_KEY_ID: "k",
  S3_SECRET_ACCESS_KEY: "s",
};

describe("loadEnv", () => {
  it("assembles one-level hostnames from labels and the base domain", () => {
    const env = loadEnv(base);
    expect(env.hosts).toEqual({
      platform: "designos.example.test",
      staging: "designos-staging.example.test",
      auth: "designos-auth.example.test",
      customerFallback: "customers.example.test",
    });
    expect(env.AI_ENABLED).toBe(false);
    expect(env.AI_STUDIO_EXCLUDED_COUNTRIES).toContain("GB");
    expect(env.AI_STUDIO_EXCLUDED_COUNTRIES).toContain("XX");
  });

  it("derives Keycloak settings from the auth host unless overridden", () => {
    expect(loadEnv(base).keycloak).toEqual({
      issuer: "https://designos-auth.example.test/realms/designos",
      jwksUri: "https://designos-auth.example.test/realms/designos/protocol/openid-connect/certs",
      audience: "designos-api",
      allowedAuthorizedParties: ["designos-web"],
    });
    const dev = loadEnv({
      ...base,
      KEYCLOAK_ISSUER: "http://localhost:58080/realms/designos",
      KEYCLOAK_JWKS_URI: "http://keycloak:8080/realms/designos/protocol/openid-connect/certs",
      KEYCLOAK_ALLOWED_AZP: "designos-web, designos-cli",
    });
    expect(dev.keycloak.issuer).toBe("http://localhost:58080/realms/designos");
    expect(dev.keycloak.jwksUri).toContain("keycloak:8080");
    expect(dev.keycloak.allowedAuthorizedParties).toEqual(["designos-web", "designos-cli"]);
  });

  it("fails fast with a readable message when required values are missing", () => {
    expect(() => loadEnv({})).toThrow(/PLATFORM_BASE_DOMAIN/);
  });

  it("rejects nested labels (hostnames must be one level deep)", () => {
    expect(() => loadEnv({ ...base, AUTH_HOST_LABEL: "auth.designos" })).toThrow(/single DNS label/);
  });

  it("refuses LangSmith tracing (Rule 4)", () => {
    // negative test proving the schema refuses tracing
    expect(() => loadEnv({ ...base, LANGSMITH_TRACING: "true" })).toThrow(/LANGSMITH_TRACING/); // langsmith-check-exempt
  });
});

describe("map tiles", () => {
  it("is off unless configured, and needs an address for a real tile server", () => {
    const off = loadEnv(base);
    expect([off.MAP_TILES_PROVIDER, off.MAP_TILES_DAILY_CAP]).toEqual(["off", 3000]);
    expect(off.MAP_TILES_ATTRIBUTION).toContain("OpenStreetMap");
    expect(loadEnv({ ...base, MAP_TILES_PROVIDER: "mock" }).MAP_TILES_PROVIDER).toBe("mock");
    const http = loadEnv({
      ...base,
      MAP_TILES_PROVIDER: "http",
      MAP_TILES_URL: "https://tiles.example.test/{z}/{x}/{y}.png",
      MAP_TILES_DAILY_CAP: "500",
    });
    expect([http.MAP_TILES_URL, http.MAP_TILES_DAILY_CAP]).toEqual([
      "https://tiles.example.test/{z}/{x}/{y}.png",
      500,
    ]);
    expect(() => loadEnv({ ...base, MAP_TILES_PROVIDER: "http" })).toThrow(/MAP_TILES_URL/);
    expect(() => loadEnv({ ...base, MAP_TILES_PROVIDER: "google" })).toThrow();
  });
});

describe("e-mail", () => {
  it("is off unless configured, with the free relay's daily allowance as the default", () => {
    const off = loadEnv(base);
    expect([off.EMAIL_PROVIDER, off.EMAIL_DAILY_CAP, off.EMAIL_TENANT_DAILY_CAP]).toEqual(["off", 300, 100]);
    expect([off.SMTP_PORT, off.SMTP_FALLBACK_PORT, off.EMAIL_FALLBACK_DAILY_CAP]).toEqual([587, 465, 100]);
  });

  it("needs a sender when on, and a server for SMTP", () => {
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: "mock" })).toThrow(/EMAIL_FROM/);
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: "mock", EMAIL_FROM: "nobody" })).toThrow(/EMAIL_FROM/);
    const mock = loadEnv({ ...base, EMAIL_PROVIDER: "mock", EMAIL_FROM: "no-reply@example.test" });
    expect(mock.EMAIL_FROM).toBe("no-reply@example.test");
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: "smtp", EMAIL_FROM: "no-reply@example.test" })).toThrow(
      /SMTP_HOST/,
    );
    const smtp = loadEnv({
      ...base,
      EMAIL_PROVIDER: "smtp",
      EMAIL_FROM: "no-reply@example.test",
      SMTP_HOST: "smtp.example.test",
      SMTP_PORT: "2525",
      EMAIL_TENANT_DAILY_CAP: "20",
    });
    expect([smtp.SMTP_HOST, smtp.SMTP_PORT, smtp.EMAIL_TENANT_DAILY_CAP]).toEqual([
      "smtp.example.test",
      2525,
      20,
    ]);
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: "sendgrid" })).toThrow();
  });

  it("reads an empty value as not set, the way compose passes optional settings", () => {
    const env = loadEnv({
      ...base,
      EMAIL_PROVIDER: "",
      EMAIL_FROM: "",
      SMTP_HOST: "",
      SMTP_PORT: "",
      EMAIL_FALLBACK_FROM: "",
      METRICS_TOKEN: "",
    });
    expect([env.EMAIL_PROVIDER, env.EMAIL_FROM, env.SMTP_HOST, env.SMTP_PORT]).toEqual([
      "off",
      undefined,
      undefined,
      587,
    ]);
    expect(env.METRICS_TOKEN).toBeUndefined();
  });

  it("links to the platform host unless told where people open the app", () => {
    expect(loadEnv(base).publicUrl).toBe("https://designos.example.test");
    expect(loadEnv({ ...base, PUBLIC_URL: "http://localhost:3400/" }).publicUrl).toBe(
      "http://localhost:3400",
    );
  });
});

describe("web push", () => {
  const keys = { VAPID_PUBLIC_KEY: `B${"a".repeat(86)}`, VAPID_PRIVATE_KEY: "b".repeat(43) };

  it("is off unless configured and needs its keys and a contact address when on", () => {
    const off = loadEnv(base);
    expect([off.PUSH_PROVIDER, off.PUSH_ALLOWED_HOSTS]).toEqual(["off", []]);
    expect(loadEnv({ ...base, PUSH_PROVIDER: "mock" }).PUSH_PROVIDER).toBe("mock");
    expect(() => loadEnv({ ...base, PUSH_PROVIDER: "webpush" })).toThrow(/VAPID_PUBLIC_KEY/);
    expect(() => loadEnv({ ...base, PUSH_PROVIDER: "webpush", ...keys })).toThrow(/VAPID_SUBJECT/);
    expect(() =>
      loadEnv({ ...base, PUSH_PROVIDER: "webpush", ...keys, VAPID_SUBJECT: "admin@example.test" }),
    ).toThrow(/VAPID_SUBJECT/);
    expect(() => loadEnv({ ...base, VAPID_PUBLIC_KEY: "not a key" })).toThrow(/VAPID_PUBLIC_KEY/);
    const on = loadEnv({
      ...base,
      PUSH_PROVIDER: "webpush",
      ...keys,
      VAPID_SUBJECT: "mailto:admin@example.test",
      PUSH_ALLOWED_HOSTS: "Push.Example.test, fcm.googleapis.com",
    });
    expect(on.PUSH_ALLOWED_HOSTS).toEqual(["push.example.test", "fcm.googleapis.com"]);
    expect(on.VAPID_SUBJECT).toBe("mailto:admin@example.test");
  });
});

describe("photo-like renders", () => {
  it("keeps rendering off unless it is switched on, and Blender needs its program named", () => {
    const off = loadEnv(base);
    expect([off.RENDER_PROVIDER, off.RENDER_TIMEOUT_SECONDS, off.RENDER_THREADS]).toEqual(["off", 600, 4]);
    expect([off.RENDER_DRAFT_DAILY_CAP, off.RENDER_FINAL_DAILY_CAP]).toEqual([60, 20]);
    // A worker takes work from both queues unless told which; the one beside Blender takes renders only.
    expect(off.WORKER_QUEUES).toEqual(["default", "render"]);
    expect(loadEnv({ ...base, WORKER_QUEUES: " render ," }).WORKER_QUEUES).toEqual(["render"]);
    expect(loadEnv({ ...base, RENDER_PROVIDER: "mock" }).RENDER_PROVIDER).toBe("mock");
    // The API is told that rendering is on without having Blender itself: only the render worker names it.
    expect(loadEnv({ ...base, RENDER_PROVIDER: "blender" }).BLENDER_BIN).toBeUndefined();
    const on = loadEnv({
      ...base,
      RENDER_PROVIDER: "blender",
      BLENDER_BIN: "/opt/blender/blender",
      RENDER_THREADS: "6",
    });
    expect([on.BLENDER_BIN, on.RENDER_THREADS]).toEqual(["/opt/blender/blender", 6]);
  });
});

describe("the AI worker's way in", () => {
  it("is closed unless a long token is set", () => {
    expect(loadEnv({ ...base }).AI_WORKER_TOKEN).toBeUndefined();
    expect(loadEnv({ ...base, AI_WORKER_TOKEN: "t".repeat(40) }).AI_WORKER_TOKEN).toHaveLength(40);
    expect(() => loadEnv({ ...base, AI_WORKER_TOKEN: "short" })).toThrow();
  });

  it("has an allowance for every task and every provider, which a setting can change", () => {
    const usual = loadEnv({ ...base });
    expect([
      usual.AI_FLOORPLAN_MONTHLY_CAP,
      usual.AI_TEXT_MONTHLY_CAP,
      usual.AI_MODERATION_MONTHLY_CAP,
    ]).toEqual([60, 300, 600]);
    expect([usual.AI_GROQ_DAILY_CALLS, usual.AI_GOOGLE_DAILY_CALLS]).toEqual([800, 800]);
    expect(loadEnv({ ...base, AI_TEXT_MONTHLY_CAP: "0", AI_GROQ_DAILY_CALLS: "25" })).toMatchObject({
      AI_TEXT_MONTHLY_CAP: 0,
      AI_GROQ_DAILY_CALLS: 25,
    });
    expect(() => loadEnv({ ...base, AI_GOOGLE_DAILY_CALLS: "-1" })).toThrow();
  });
});
