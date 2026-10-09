import { loadEnv } from "@designos/config";
import { createDb } from "@designos/db";
import { flushErrorReporting, initErrorReporting, initTracing } from "@designos/observability";
import pino from "pino";
import { createWorkerTelemetry, startMetricsServer } from "./telemetry.js";
import { createConnection, createQueue, createWorker, scheduleRecurringJobs } from "./worker.js";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });
const env = loadEnv(process.env);
const db = createDb({ appUrl: env.DATABASE_URL_APP, platformUrl: env.DATABASE_URL_PLATFORM });
const connection = createConnection(env.VALKEY_URL);
initErrorReporting({ dsn: env.GLITCHTIP_DSN, service: "designos-worker", environment: env.NODE_ENV });
const tracing = initTracing({ serviceName: "designos-worker", endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT });
const queue = createQueue(connection);
const telemetry = createWorkerTelemetry({ tracer: tracing.tracer, queues: { default: queue } });
const metricsServer = await startMetricsServer({
  metrics: telemetry.metrics,
  port: Number(process.env.WORKER_METRICS_PORT ?? 9465),
  host: process.env.WORKER_METRICS_HOST ?? "127.0.0.1",
  token: env.METRICS_TOKEN,
});
const worker = createWorker(connection, { db }, 4, telemetry);
await scheduleRecurringJobs(queue);

worker.on("completed", (job) => {
  log.info({ job: job.name, id: job.id }, "job completed");
});
worker.on("failed", (job, err) => {
  log.error({ job: job?.name, id: job?.id, err: err.message }, "job failed");
});

const shutdown = async (): Promise<void> => {
  metricsServer.close();
  await worker.close();
  await queue.close();
  await tracing.shutdown();
  await flushErrorReporting();
  await db.close();
  connection.disconnect();
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
log.info("worker started");
