import "server-only";
import type { KeyValueStore } from "@designos/auth";
import { Redis } from "ioredis";
import { env } from "./env";

const globalForValkey = globalThis as unknown as { __valkey?: Redis };

function client(): Redis {
  globalForValkey.__valkey ??= new Redis(env().VALKEY_URL, {
    maxRetriesPerRequest: 2,
    enableOfflineQueue: true,
    lazyConnect: false,
  });
  return globalForValkey.__valkey;
}

export const kv: KeyValueStore = {
  get: (key) => client().get(key),
  set: async (key, value, ttlSeconds) => {
    await client().set(key, value, "EX", ttlSeconds);
  },
  del: async (key) => {
    await client().del(key);
  },
};
