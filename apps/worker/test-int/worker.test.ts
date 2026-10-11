import { randomUUID } from "node:crypto";
import { createDb, seed } from "@designos/db";
import { QueueEvents, type Queue, type Worker } from "bullmq";
import pg from "pg";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatch, createConnection, createQueue, createWorker, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

const platformPool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
let connection: Redis;
let queue: Queue;
let worker: Worker;
let events: QueueEvents;
let blacker = "";
let uae = "";
/** The database's clock just before this file wrote its rows: other suites share the database and write audit events too. */
let since = "";

async function auditRows(tenant: string, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await platformPool.query(
      "INSERT INTO app.audit_events(tenant_id,actor_kind,action,entity_type) VALUES ($1,'system',$2,'worker_test')",
      [tenant, `t.${String(i)}`],
    );
  }
}

beforeAll(async () => {
  await seed(urls.platform);
  blacker = (await platformPool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0]
    .id as string;
  uae = (await platformPool.query("SELECT id FROM platform.tenants WHERE slug='test-interiors'")).rows[0]
    .id as string;
  since = ((await platformPool.query("SELECT now() AS at")).rows[0].at as Date).toISOString();
  await auditRows(blacker, 3);
  await auditRows(uae, 5);
  connection = createConnection(urls.valkey);
  const name = `default`;
  queue = createQueue(connection, name);
  await queue.obliterate({ force: true });
  worker = createWorker(connection, { db }, 2);
  events = new QueueEvents(name, { connection: createConnection(urls.valkey) });
  await events.waitUntilReady();
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await queue.close();
  connection.disconnect();
  await db.close();
  await platformPool.end();
});

describe("dispatch", () => {
  it("runs noop with or without a tenant", async () => {
    expect(await dispatch({ db }, "noop", { note: "hi" })).toEqual({ ok: true, note: "hi" });
    expect(await dispatch({ db }, "noop", {})).toEqual({ ok: true, note: null });
  });

  it("re-establishes tenant context: an export sees only its own tenant's events", async () => {
    const a = (await dispatch({ db }, "audit-export", { tenantId: blacker, from: since })) as {
      count: number;
      checksum: string;
    };
    const b = (await dispatch({ db }, "audit-export", { tenantId: uae, from: since })) as {
      count: number;
      checksum: string;
    };
    expect(a.count).toBe(3);
    expect(b.count).toBe(5);
    expect(a.checksum).not.toBe(b.checksum);
    expect(await dispatch({ db }, "audit-export", { tenantId: blacker, from: since })).toEqual(a); // repeatable
  });

  it("rejects unknown jobs and payloads without a tenant id", async () => {
    await expect(dispatch({ db }, "nope", {})).rejects.toBeInstanceOf(InvalidJobError);
    await expect(dispatch({ db }, "audit-export", {})).rejects.toThrow(/tenantId/);
    await expect(dispatch({ db }, "audit-export", { tenantId: "not-a-uuid" })).rejects.toBeInstanceOf(
      InvalidJobError,
    );
  });

  it("returns nothing for a tenant id that does not exist (RLS, not an error)", async () => {
    const r = (await dispatch({ db }, "audit-export", { tenantId: randomUUID() })) as { count: number };
    expect(r.count).toBe(0);
  });
});

describe("queue end to end through Valkey", () => {
  it("processes an audit-export job and returns its result", async () => {
    const job = await queue.add("audit-export", { tenantId: uae, from: since });
    const result = (await job.waitUntilFinished(events, 15_000)) as { count: number; tenantId: string };
    expect(result).toMatchObject({ count: 5, tenantId: uae });
  });

  it("fails a malformed job permanently without retrying", async () => {
    const job = await queue.add("audit-export", { nope: true });
    await expect(job.waitUntilFinished(events, 15_000)).rejects.toThrow(/Invalid payload/);
    const state = await queue.getJob(String(job.id));
    expect(state?.attemptsMade).toBe(1);
  });
});

describe("recurring jobs", () => {
  it("registers each scheduler once, however many workers start", async () => {
    const { scheduleRecurringJobs } = await import("../src/worker.js");
    const q = createQueue(connection, "recurring-q");
    await q.obliterate({ force: true });
    await scheduleRecurringJobs(q);
    await scheduleRecurringJobs(q);
    const schedulers = await q.getJobSchedulers();
    expect(schedulers.map((s) => [s.name, Number(s.every)]).sort()).toEqual([
      ["crm-reminders", 60_000],
      ["intake-sweep", 21_600_000],
      ["invoice-reminders", 900_000],
      ["notification-emails", 60_000],
      ["notification-pushes", 60_000],
      ["quote-expiry", 900_000],
    ]);
    await q.obliterate({ force: true });
    await q.close();
  });
});

describe("worker telemetry", () => {
  it("counts jobs by name and outcome, exposes queue depth, and gates the scrape endpoint", async () => {
    const { createWorkerTelemetry, startMetricsServer } = await import("../src/telemetry.js");
    const { initTracing } = await import("@designos/observability");
    const tracing = initTracing({ serviceName: "test-worker" });
    const q = createQueue(connection, "telemetry-q");
    await q.obliterate({ force: true });
    const telemetry = createWorkerTelemetry({ tracer: tracing.tracer, queues: { "telemetry-q": q } });
    const w = createWorker(connection, { db }, 1, telemetry);
    // the worker consumes "default"; run one job there
    const job = await queue.add("noop", { note: "t" });
    await job.waitUntilFinished(events, 15_000);
    await w.close();
    const bad = await telemetry
      .instrument("audit-export", () => Promise.reject(new Error("x")))
      .catch(() => "failed");
    expect(bad).toBe("failed");
    await telemetry.instrument("noop", () => Promise.resolve(1));

    const server = await startMetricsServer({
      metrics: telemetry.metrics,
      port: 0,
      token: "worker-scrape-token-123",
    });
    const port = (server.address() as { port: number }).port;
    try {
      expect((await fetch(`http://127.0.0.1:${String(port)}/metrics`)).status).toBe(403);
      const ok = await fetch(`http://127.0.0.1:${String(port)}/metrics`, {
        headers: { Authorization: "Bearer worker-scrape-token-123" },
      });
      expect(ok.status).toBe(200);
      const text = await ok.text();
      expect(text).toContain('designos_worker_jobs_total{name="noop",outcome="completed"}');
      expect(text).toContain('designos_worker_jobs_total{name="audit-export",outcome="failed"} 1');
      expect(text).toContain('designos_worker_queue_jobs{queue="telemetry-q",state="waiting"} 0');
      expect(text).toContain("designos_worker_job_duration_seconds_bucket");
      expect((await fetch(`http://127.0.0.1:${String(port)}/healthz`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${String(port)}/other`)).status).toBe(404);
    } finally {
      server.close();
      await q.close();
      await tracing.shutdown();
    }
  });
});
