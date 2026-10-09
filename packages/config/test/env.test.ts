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
