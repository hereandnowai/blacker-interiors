import type { Redis } from "ioredis";

/** Counters for public endpoints. Both methods answer "may this go ahead?". */
export interface RateLimiter {
  /** Counts one hit against `key`; false once more than `limit` arrived within `windowSeconds`. */
  hit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
  /** True the first time `key` is seen within `ttlSeconds`, false on a repeat. */
  once(key: string, ttlSeconds: number): Promise<boolean>;
}

const TIMEOUT_MS = 400;
const withTimeout = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error("rate limiter timeout"));
      }, TIMEOUT_MS).unref();
    }),
  ]);

/**
 * Valkey-backed. When Valkey is slow or down the limiter lets requests through: a public form that still demands its
 * proof of work is better than one that turns every visitor away because a cache is restarting.
 */
export function createValkeyRateLimiter(valkey: Redis): RateLimiter {
  return {
    async hit(key, limit, windowSeconds) {
      try {
        const name = `rl:${key}`;
        const count = await withTimeout(valkey.incr(name));
        if (count === 1) await withTimeout(valkey.expire(name, windowSeconds));
        return count <= limit;
      } catch {
        return true;
      }
    },
    async once(key, ttlSeconds) {
      try {
        return (await withTimeout(valkey.set(`once:${key}`, "1", "EX", ttlSeconds, "NX"))) === "OK";
      } catch {
        return true;
      }
    },
  };
}
