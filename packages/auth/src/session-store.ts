import { randomBytes } from "node:crypto";
import { hashToken } from "./magic-link.js";
import { sealSession, unsealSession, type SessionPayload } from "./session.js";

/** Minimal key-value surface (Valkey/ioredis satisfies it) so the store is testable without a server. */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

export interface SessionStoreOptions {
  kv: KeyValueStore;
  /** 32-byte key used to encrypt payloads at rest. */
  key: Uint8Array;
  /** Idle lifetime; every replace() renews it, up to maxLifetimeSeconds from creation. */
  ttlSeconds: number;
  /** Absolute lifetime from creation, however active the user is. */
  maxLifetimeSeconds: number;
  now?: () => Date;
}

const ID_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Server-side sessions: the browser holds only a random 256-bit id. Tokens stay in Valkey, encrypted, so they never
 * reach the browser, do not hit cookie size limits, and a logout or revocation takes effect immediately.
 */
export function createSessionStore(options: SessionStoreOptions) {
  const now = options.now ?? (() => new Date());
  const storageKey = (id: string): string => `designos:sess:${hashToken(id)}`;

  async function write(id: string, payload: SessionPayload, createdAt: number): Promise<void> {
    const remaining = Math.max(
      1,
      Math.min(
        options.ttlSeconds,
        createdAt + options.maxLifetimeSeconds - Math.floor(now().getTime() / 1000),
      ),
    );
    const sealed = await sealSession({ ...payload, _created: createdAt }, options.key, remaining, now());
    await options.kv.set(storageKey(id), sealed, remaining);
  }

  return {
    async create(payload: SessionPayload): Promise<string> {
      const id = randomBytes(32).toString("base64url");
      await write(id, payload, Math.floor(now().getTime() / 1000));
      return id;
    },
    async read(id: string | undefined): Promise<SessionPayload | null> {
      if (!id || !ID_RE.test(id)) return null;
      const sealed = await options.kv.get(storageKey(id));
      if (!sealed) return null;
      const payload = await unsealSession(sealed, options.key, now());
      if (!payload) return null;
      const created = typeof payload._created === "number" ? payload._created : 0;
      if (created + options.maxLifetimeSeconds <= Math.floor(now().getTime() / 1000)) {
        await options.kv.del(storageKey(id));
        return null;
      }
      const rest: SessionPayload = { ...payload };
      delete rest._created;
      return rest;
    },
    /** Replaces the payload (e.g. after a token refresh) and renews the idle timeout, never beyond the absolute maximum. */
    async replace(id: string, payload: SessionPayload): Promise<boolean> {
      if (!ID_RE.test(id)) return false;
      const sealed = await options.kv.get(storageKey(id));
      if (!sealed) return false;
      const current = await unsealSession(sealed, options.key, now());
      const created = typeof current?._created === "number" ? current._created : null;
      if (created === null) return false;
      await write(id, payload, created);
      return true;
    },
    async destroy(id: string | undefined): Promise<void> {
      if (id && ID_RE.test(id)) await options.kv.del(storageKey(id));
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

/**
 * Open-redirect protection for post-login redirects: only same-site absolute paths are accepted.
 * Rejects scheme-relative (//x), backslash tricks, control characters and anything not starting with a single slash.
 */
export function safeReturnTo(value: string | null | undefined, fallback = "/"): string {
  if (!value || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, "http://placeholder.invalid");
    if (url.origin !== "http://placeholder.invalid") return fallback;
  } catch {
    return fallback;
  }
  return value;
}
