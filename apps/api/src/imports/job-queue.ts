import { Queue } from "bullmq";
import type { Redis } from "ioredis";

/** Hands long work to the worker (`apps/worker`). The API never does that work in a request. */
export interface JobQueue {
  enqueue(name: string, data: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

/**
 * The worker's `default` queue (BullMQ over Valkey), with the same retry settings the worker uses for its own jobs.
 * The queue object is made on first use, so an API that never enqueues anything opens no extra connection.
 */
export function createBullJobQueue(connect: () => Redis): JobQueue {
  let queue: Queue | undefined;
  return {
    async enqueue(name, data) {
      queue ??= new Queue("default", {
        connection: connect(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 2_000 },
          removeOnComplete: { age: 3_600, count: 1_000 },
          removeOnFail: { age: 7 * 24 * 3_600 },
        },
      });
      await queue.add(name, data);
    },
    async close() {
      await queue?.close();
    },
  };
}
