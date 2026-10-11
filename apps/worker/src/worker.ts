import { Queue, UnrecoverableError, Worker, type ConnectionOptions, type Job } from "bullmq";
import { Redis } from "ioredis";
import { isJobName, jobSchemas, QUEUES, RECURRING_JOBS } from "./jobs.js";
import type { WorkerTelemetry } from "./telemetry.js";
import { intakeSweep } from "./intake-sweep.js";
import { planRedact } from "./plan-redact.js";
import {
  auditExport,
  crmReminders,
  designRender,
  leadImport,
  noop,
  notificationEmails,
  notificationPushes,
  quoteExpiry,
  documentPdf,
  invoiceReminders,
  quotePdf,
  type Deps,
} from "./processors.js";

/** Malformed jobs never succeed on retry, so BullMQ must fail them immediately. */
export class InvalidJobError extends UnrecoverableError {}

/**
 * Validates the payload with the job's schema, then dispatches. Unknown names and bad payloads fail permanently.
 * `meta.lastAttempt` tells a job that no retry will follow this run.
 */
export async function dispatch(
  deps: Deps,
  name: string,
  rawData: unknown,
  meta: { lastAttempt: boolean } = { lastAttempt: true },
): Promise<unknown> {
  if (!isJobName(name)) throw new InvalidJobError(`Unknown job: ${name}`);
  const parsed = jobSchemas[name].safeParse(rawData);
  if (!parsed.success) {
    throw new InvalidJobError(
      `Invalid payload for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  switch (name) {
    case "noop":
      return noop(parsed.data as never);
    case "audit-export":
      return auditExport(deps, parsed.data as never);
    case "crm-reminders":
      return crmReminders(deps, parsed.data as never);
    case "lead-import":
      return leadImport(deps, parsed.data as never, meta);
    case "notification-emails":
      return notificationEmails(deps, parsed.data as never);
    case "notification-pushes":
      return notificationPushes(deps, parsed.data as never);
    case "quote-expiry":
      return quoteExpiry(deps);
    case "invoice-reminders":
      return invoiceReminders(deps);
    case "quote-pdf":
      return quotePdf(deps, parsed.data as never, meta);
    case "document-pdf":
      return documentPdf(deps, parsed.data as never, meta);
    case "design-render":
      return designRender(deps, parsed.data as never, meta);
    case "plan-redact":
      return planRedact(deps, parsed.data as never, meta);
    case "intake-sweep":
      return intakeSweep(deps);
  }
}

export function createConnection(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null }); // required by BullMQ workers
}

export function createQueue(connection: ConnectionOptions, name: string = QUEUES.default): Queue {
  return new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { age: 3_600, count: 1_000 },
      removeOnFail: { age: 7 * 24 * 3_600 },
    },
  });
}

/**
 * Registers the worker's own recurring jobs. A scheduler is keyed by the job name, so every worker instance and every
 * restart upserts the same one instead of adding another.
 */
export async function scheduleRecurringJobs(queue: Queue): Promise<void> {
  for (const job of RECURRING_JOBS) {
    await queue.upsertJobScheduler(job.name, { every: job.everyMs }, { name: job.name, data: job.data });
  }
}

export function createWorker(
  connection: ConnectionOptions,
  deps: Deps,
  concurrency = 4,
  telemetry?: WorkerTelemetry,
  /** The queue to take work from: `default`, or `render` for the worker that has Blender beside it. */
  queueName: string = QUEUES.default,
): Worker {
  const run = (job: Job): Promise<unknown> =>
    dispatch(deps, job.name, job.data, { lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) });
  return new Worker(
    queueName,
    (job: Job) => (telemetry ? telemetry.instrument(job.name, () => run(job)) : run(job)),
    {
      connection,
      concurrency,
    },
  );
}
