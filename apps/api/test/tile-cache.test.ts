import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import { createValkeyTileCache, decodeTile, encodeTile } from "../src/map/tile-cache.js";

const tile = { body: new Uint8Array([1, 2, 3, 250]), contentType: "image/png" };

describe("tile cache encoding", () => {
  it("round-trips the content type and the image", () => {
    expect(decodeTile(encodeTile(tile))).toEqual(tile);
    expect(decodeTile(encodeTile({ ...tile, contentType: "image/webp" }))?.contentType).toBe("image/webp");
  });

  it("treats a damaged or empty value as a miss", () => {
    expect(decodeTile(Buffer.alloc(0))).toBeNull();
    expect(decodeTile(Buffer.from([9, 1, 2]))).toBeNull();
    expect(decodeTile(Buffer.from([3, 0x61, 0x62, 0x63]))).toBeNull(); // a type and no image
    expect(() => encodeTile({ ...tile, contentType: "x".repeat(256) })).toThrow(/too long/);
  });
});

describe("Valkey tile cache", () => {
  it("stores for a week under its own prefix and reads back", async () => {
    const store = new Map<string, Buffer>();
    const sets: unknown[][] = [];
    const valkey = {
      getBuffer: (key: string) => Promise.resolve(store.get(key) ?? null),
      set: (key: string, value: Buffer, ...rest: unknown[]) => {
        sets.push([key, ...rest]);
        store.set(key, value);
        return Promise.resolve("OK");
      },
    } as unknown as Redis;
    const cache = createValkeyTileCache(valkey);
    expect(await cache.get("http:1/0/0")).toBeNull();
    await cache.set("http:1/0/0", tile);
    expect(await cache.get("http:1/0/0")).toEqual(tile);
    expect(sets).toEqual([["map:tile:http:1/0/0", "EX", 604_800]]);
  });

  it("misses instead of failing when Valkey is down or does not answer", async () => {
    const down = {
      getBuffer: () => Promise.reject(new Error("ECONNREFUSED")),
      set: () => new Promise(() => undefined), // never answers
    } as unknown as Redis;
    const cache = createValkeyTileCache(down);
    expect(await cache.get("http:1/0/0")).toBeNull();
    await expect(cache.set("http:1/0/0", tile)).resolves.toBeUndefined();
  });
});
