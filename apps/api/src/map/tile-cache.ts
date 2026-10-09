import type { Tile } from "@designos/integrations-maps";
import type { Redis } from "ioredis";

/** Tiles already fetched, shared by every workspace: a tile is the same picture whoever asks for it. */
export interface TileCache {
  get(key: string): Promise<Tile | null>;
  set(key: string, tile: Tile): Promise<void>;
}

/** Tile servers ask clients to keep tiles for at least a week. */
const TTL_SECONDS = 7 * 24 * 3_600;
/** A cache that does not answer quickly is skipped; the map must not wait for it. */
const TIMEOUT_MS = 400;

const withTimeout = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error("tile cache timeout"));
      }, TIMEOUT_MS).unref();
    }),
  ]);

/** One value per tile: a length byte, the content type, then the image. */
export const encodeTile = (tile: Tile): Buffer => {
  const type = Buffer.from(tile.contentType, "utf8");
  if (type.byteLength > 255) throw new Error("Content type too long");
  return Buffer.concat([Buffer.from([type.byteLength]), type, Buffer.from(tile.body)]);
};

export const decodeTile = (value: Buffer): Tile | null => {
  const length = value[0];
  if (length === undefined || value.byteLength <= 1 + length) return null;
  return {
    contentType: value.subarray(1, 1 + length).toString("utf8"),
    body: new Uint8Array(value.subarray(1 + length)),
  };
};

/** Best effort: when Valkey is slow or down the cache simply misses, and the tile comes from the provider. */
export function createValkeyTileCache(valkey: Redis): TileCache {
  return {
    async get(key) {
      try {
        const value = await withTimeout(valkey.getBuffer(`map:tile:${key}`));
        return value ? decodeTile(value) : null;
      } catch {
        return null;
      }
    },
    async set(key, tile) {
      try {
        await withTimeout(valkey.set(`map:tile:${key}`, encodeTile(tile), "EX", TTL_SECONDS));
      } catch {
        // not cached this time
      }
    },
  };
}
