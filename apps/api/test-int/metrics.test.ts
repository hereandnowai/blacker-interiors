import "reflect-metadata";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configureApp } from "../src/bootstrap.js";
import { urls } from "./env.js";

const base = {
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
};

async function boot(extra: Record<string, string>): Promise<NestExpressApplication> {
  delete process.env.METRICS_TOKEN;
  Object.assign(process.env, base, extra);
  const { AppModule } = await import("../src/app.module.js");
  const app = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  ).createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

describe("metrics endpoint without a token (private network only)", () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await boot({});
  });
  afterAll(async () => {
    await app.close();
  });

  it("serves Prometheus text to a private address from any Host and counts requests by route template", async () => {
    await request(app.getHttpServer())
      .get("/t/ghost-workspace/me")
      .set("Host", "designos.example.test")
      .expect(404);
    await request(app.getHttpServer()).get("/healthz").expect(200);
    const res = await request(app.getHttpServer())
      .get("/metrics")
      .set("Host", "anything.invalid")
      .expect(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toContain("designos_api_http_requests_total");
    expect(res.text).toContain('status_class="4xx"');
    expect(res.text).toContain("designos_api_process_cpu_user_seconds_total");
    expect(res.text).not.toContain("ghost-workspace"); // no tenant or path detail in labels
    expect(res.text).not.toMatch(/route="\/healthz"|route="\/metrics"/); // probes are not measured
  });

  it("is not listed in the public API description", async () => {
    const { buildOpenApi } = await import("../src/openapi.js");
    expect(Object.keys((buildOpenApi(app) as { paths: Record<string, unknown> }).paths)).not.toContain(
      "/metrics",
    );
  });
});

describe("metrics endpoint with a token", () => {
  let app: NestExpressApplication;
  const token = "scrape-token-0123456789";
  beforeAll(async () => {
    app = await boot({ METRICS_TOKEN: token });
  });
  afterAll(async () => {
    await app.close();
    delete process.env.METRICS_TOKEN;
  });

  it("needs the exact bearer token, even from a private address", async () => {
    const http = () => request(app.getHttpServer());
    expect((await http().get("/metrics").expect(403)).body.error.code).toBe("forbidden");
    await http().get("/metrics").set("Authorization", "Bearer wrong-token-0123456789").expect(403);
    await http().get("/metrics").set("Authorization", `Bearer ${token}`).expect(200);
  });
});
