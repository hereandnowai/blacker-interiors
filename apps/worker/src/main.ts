import { loadEnv } from "@designos/config";
import { createDb } from "@designos/db";
import pino from "pino";
import { createConnection, createWorker } from "./worker.js";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });
const env = loadEnv(process.env);
const db = createDb({ appUrl: env.DATABASE_URL_APP, platformUrl: env.DATABASE_URL_PLATFORM });
const connection = createConnection(env.VALKEY_URL);
const worker = createWorker(connection, { db });

worker.on("completed", (job) => {
  log.info({ job: job.name, id: job.id }, "job completed");
});
worker.on("failed", (job, err) => {
  log.error({ job: job?.name, id: job?.id, err: err.message }, "job failed");
});

const shutdown = async (): Promise<void> => {
  await worker.close();
  await db.close();
  connection.disconnect();
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
log.info("worker started");
