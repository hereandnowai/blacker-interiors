import { createServer, type Server } from "node:http";
import {
  captureError,
  createMetrics,
  isMetricsRequestAllowed,
  withSpan,
  type Metrics,
} from "@designos/observability";
import { Counter, Gauge, Histogram } from "prom-client";
import type { Tracer } from "@opentelemetry/api";

export interface QueueCounts {
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
}

const STATES = ["waiting", "active", "delayed", "failed", "completed", "paused"] as const;

/** Job metrics are labelled by job name and outcome only: no tenant, no payload. */
export function createWorkerTelemetry(options: { tracer: Tracer; queues: Record<string, QueueCounts> }) {
  const metrics: Metrics = createMetrics({
    prefix: "designos_worker_",
    ignorePaths: ["/healthz", "/metrics"],
  });
  const jobs = new Counter({
    name: "designos_worker_jobs_total",
    help: "Processed jobs by name and outcome",
    labelNames: ["name", "outcome"] as const,
    registers: [metrics.registry],
  });
  const duration = new Histogram({
    name: "designos_worker_job_duration_seconds",
    help: "Job processing time by name",
    labelNames: ["name"] as const,
    buckets: [0.01, 0.05, 0.25, 1, 5, 15, 60, 300],
    registers: [metrics.registry],
  });
  // Registered with the registry on construction; its collect() hook refreshes the values at each scrape.
  new Gauge({
    name: "designos_worker_queue_jobs",
    help: "Jobs per queue and state (collected at scrape time)",
    labelNames: ["queue", "state"] as const,
    registers: [metrics.registry],
    async collect() {
      for (const [queue, q] of Object.entries(options.queues)) {
        const counts = await q.getJobCounts(...STATES);
        for (const state of STATES) this.set({ queue, state }, counts[state] ?? 0);
      }
    },
  });

  /** Wraps one job: a span, a duration sample, an outcome count, and error reporting with the job name only. */
  async function instrument<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const stop = duration.startTimer({ name });
    try {
      const result = await withSpan(options.tracer, `job ${name}`, { "designos.job": name }, fn);
      jobs.inc({ name, outcome: "completed" });
      return result;
    } catch (err) {
      jobs.inc({ name, outcome: "failed" });
      captureError(err, {});
      throw err;
    } finally {
      stop();
    }
  }

  return { metrics, instrument };
}

export type WorkerTelemetry = ReturnType<typeof createWorkerTelemetry>;

/** Tiny scrape server (no framework). Same access rule as the API: token if configured, else private addresses only. */
export function startMetricsServer(options: {
  metrics: Metrics;
  port: number;
  host?: string;
  token?: string | undefined;
}): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"ok"}');
      return;
    }
    if (req.url !== "/metrics" || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    const allowed = isMetricsRequestAllowed({
      token: options.token,
      authorization: req.headers.authorization,
      remoteAddress: req.socket.remoteAddress,
    });
    if (!allowed) {
      res
        .writeHead(403, { "Content-Type": "application/json" })
        .end('{"error":{"code":"forbidden","message":"Forbidden"}}');
      return;
    }
    options.metrics.render().then(
      (text) =>
        res
          .writeHead(200, { "Content-Type": options.metrics.contentType, "Cache-Control": "no-store" })
          .end(text),
      () => res.writeHead(500).end(),
    );
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host ?? "127.0.0.1", () => {
      resolve(server);
    });
  });
}
