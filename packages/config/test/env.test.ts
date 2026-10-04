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
