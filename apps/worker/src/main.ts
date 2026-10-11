import { loadEnv } from "@designos/config";
import { createDb } from "@designos/db";
import { createEmailRoutes } from "@designos/integrations-email";
import { createPushProvider } from "@designos/integrations-push";
import { createOcrProvider, OCR_LANGUAGES } from "@designos/integrations-redact";
import { createRenderProvider } from "@designos/integrations-render";
import { createS3Store } from "@designos/integrations-storage";
import { flushErrorReporting, initErrorReporting, initTracing } from "@designos/observability";
import pino from "pino";
import { createChromiumPrinter } from "./pdf-printer.js";
import { createWorkerTelemetry, startMetricsServer } from "./telemetry.js";
import { QUEUES } from "./jobs.js";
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
const routes = createEmailRoutes({
  provider: env.EMAIL_PROVIDER,
  from: env.EMAIL_FROM,
  dailyCap: env.EMAIL_DAILY_CAP,
  smtp: { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, password: env.SMTP_PASSWORD },
  fallback: {
    host: env.SMTP_FALLBACK_HOST,
    port: env.SMTP_FALLBACK_PORT,
    user: env.SMTP_FALLBACK_USER,
    password: env.SMTP_FALLBACK_PASSWORD,
    from: env.EMAIL_FALLBACK_FROM,
    dailyCap: env.EMAIL_FALLBACK_DAILY_CAP,
  },
});
const pushProvider = createPushProvider({
  provider: env.PUSH_PROVIDER,
  publicKey: env.VAPID_PUBLIC_KEY,
  privateKey: env.VAPID_PRIVATE_KEY,
  subject: env.VAPID_SUBJECT,
  ...(env.PUSH_ALLOWED_HOSTS.length > 0 ? { allowedHosts: env.PUSH_ALLOWED_HOSTS } : {}),
});
const storage = createS3Store({
  endpoint: env.S3_ENDPOINT,
  bucket: env.S3_BUCKET,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  region: env.S3_REGION,
});
// The browser starts with the first PDF, not with the worker.
const printer = createChromiumPrinter();
// Blender as a separate program (ADR-0013), or nothing: rendering is off unless it is switched on.
const renderer = createRenderProvider({
  // A worker that does not take the render queue has no painter, and needs no Blender.
  provider: env.WORKER_QUEUES.includes(QUEUES.render) ? env.RENDER_PROVIDER : "off",
  blenderBin: env.BLENDER_BIN,
  timeoutMs: env.RENDER_TIMEOUT_SECONDS * 1000,
  threads: env.RENDER_THREADS,
});
// The reader of a picture's text starts with the first plan, not with the worker. It is a file of this
// installation (ADR-0011): nothing is fetched, and no picture leaves this machine through it.
const ocr = createOcrProvider({
  provider: env.OCR_PROVIDER === "off" ? "mock" : env.OCR_PROVIDER,
  languages: OCR_LANGUAGES,
});
const deps = {
  db,
  storage,
  pdf: printer,
  render: renderer,
  ocr: env.OCR_PROVIDER === "off" ? null : ocr,
  push: pushProvider ? { provider: pushProvider, publicUrl: env.publicUrl } : null,
  email: routes ? { routes, publicUrl: env.publicUrl, tenantDailyCap: env.EMAIL_TENANT_DAILY_CAP } : null,
  warn: (details: Record<string, unknown>, message: string) => {
    log.warn(details, message);
  },
};
// Which queues this worker takes work from: the one beside Blender takes renders only, one at a time.
const workers = [
  ...(env.WORKER_QUEUES.includes(QUEUES.default) ? [createWorker(connection, deps, 4, telemetry)] : []),
  ...(env.WORKER_QUEUES.includes(QUEUES.render) && renderer
    ? [createWorker(connection, deps, 1, telemetry, QUEUES.render)]
    : []),
];
if (env.WORKER_QUEUES.includes(QUEUES.default)) await scheduleRecurringJobs(queue);

for (const worker of workers) {
  worker.on("completed", (job) => {
    log.info({ job: job.name, id: job.id }, "job completed");
  });
  worker.on("failed", (job, err) => {
    log.error({ job: job?.name, id: job?.id, err: err.message }, "job failed");
  });
}

const shutdown = async (): Promise<void> => {
  metricsServer.close();
  await Promise.all(workers.map((worker) => worker.close()));
  await printer.close();
  routes?.primary.provider.close();
  routes?.fallback?.provider.close();
  await queue.close();
  await tracing.shutdown();
  await flushErrorReporting();
  await db.close();
  connection.disconnect();
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
log.info("worker started");
