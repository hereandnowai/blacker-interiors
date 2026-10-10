import { Queue } from "bullmq";
import type { Redis } from "ioredis";

/** Hands long work to the worker (`apps/worker`). The API never does that work in a request. */
export interface JobQueue {
  /**
   * `queue` is the worker's `default` queue unless said: renders have their own (`render`, ADR-0013), and so has
   * the Python AI worker (`ai`, ADR-0012).
   */
  enqueue(name: string, data: Record<string, unknown>, queue?: "default" | "render" | "ai"): Promise<void>;
  close(): Promise<void>;
}

/**
 * The worker's `default` queue (BullMQ over Valkey), with the same retry settings the worker uses for its own jobs.
 * The queue object is made on first use, so an API that never enqueues anything opens no extra connection.
 */
export function createBullJobQueue(connect: () => Redis): JobQueue {
  const queues = new Map<string, Queue>();
  return {
    async enqueue(name, data, queue = "default") {
      let to = queues.get(queue);
      if (!to) {
        to = new Queue(queue, {
          connection: connect(),
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: "exponential", delay: 2_000 },
            removeOnComplete: { age: 3_600, count: 1_000 },
            removeOnFail: { age: 7 * 24 * 3_600 },
          },
        });
        queues.set(queue, to);
      }
      await to.add(name, data);
    },
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()));
    },
  };
}
