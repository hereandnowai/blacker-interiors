import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import { createValkeyRateLimiter } from "../src/public/rate-limiter.js";

function fakeValkey(): Redis & { expires: Map<string, number> } {
  const counters = new Map<string, number>();
  const values = new Map<string, string>();
  const expires = new Map<string, number>();
  return {
    expires,
    incr: (key: string) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return Promise.resolve(counters.get(key) ?? 0);
    },
    expire: (key: string, seconds: number) => {
      expires.set(key, seconds);
      return Promise.resolve(1);
    },
    set: (key: string, value: string, ...options: [string, number, string]) => {
      const seconds = options[1];
      if (values.has(key)) return Promise.resolve(null);
      values.set(key, value);
      expires.set(key, seconds);
      return Promise.resolve("OK");
    },
  } as unknown as Redis & { expires: Map<string, number> };
}

describe("Valkey rate limiter", () => {
  it("lets the first hits through, refuses the rest, and starts the window once", async () => {
    const valkey = fakeValkey();
    const limiter = createValkeyRateLimiter(valkey);
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await limiter.hit("enquiry:t:ip", 3, 600));
    expect(results).toEqual([true, true, true, false]);
    expect([...valkey.expires]).toEqual([["rl:enquiry:t:ip", 600]]);
    expect(await limiter.hit("enquiry:t:other", 3, 600)).toBe(true);
  });

  it("accepts a key once and remembers it for as long as asked", async () => {
    const valkey = fakeValkey();
    const limiter = createValkeyRateLimiter(valkey);
    expect(await limiter.once("captcha:abc", 300)).toBe(true);
    expect(await limiter.once("captcha:abc", 300)).toBe(false);
    expect(valkey.expires.get("once:captcha:abc")).toBe(300);
  });

  it("lets requests through when Valkey is down or silent", async () => {
    const down = {
      incr: () => Promise.reject(new Error("ECONNREFUSED")),
      set: () => new Promise(() => undefined),
    } as unknown as Redis;
    const limiter = createValkeyRateLimiter(down);
    expect(await limiter.hit("k", 1, 60)).toBe(true);
    expect(await limiter.once("k", 60)).toBe(true);
  });
});
