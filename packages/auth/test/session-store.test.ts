import { describe, expect, it } from "vitest";
import { parseSessionKey } from "../src/session.js";
import { createSessionStore, safeReturnTo, type KeyValueStore } from "../src/session-store.js";

const key = parseSessionKey(Buffer.alloc(32, 3).toString("base64"));

function memoryKv(clock: { now: Date }): KeyValueStore & { data: Map<string, { v: string; exp: number }> } {
  const data = new Map<string, { v: string; exp: number }>();
  return {
    data,
    get: (k) => {
      const e = data.get(k);
      return Promise.resolve(e && e.exp > clock.now.getTime() ? e.v : null);
    },
    set: (k, v, ttl) => {
      data.set(k, { v, exp: clock.now.getTime() + ttl * 1000 });
      return Promise.resolve();
    },
    del: (k) => {
      data.delete(k);
      return Promise.resolve();
    },
  };
}

function setup() {
  const clock = { now: new Date("2026-10-04T10:00:00Z") };
  const kv = memoryKv(clock);
  const store = createSessionStore({
    kv,
    key,
    ttlSeconds: 1800,
    maxLifetimeSeconds: 36000,
    now: () => clock.now,
  });
  const advance = (s: number) => {
    clock.now = new Date(clock.now.getTime() + s * 1000);
  };
  return { store, kv, advance };
}

describe("session store", () => {
  it("creates an opaque id and keeps tokens encrypted at rest", async () => {
    const { store, kv } = setup();
    const id = await store.create({ accessToken: "secret-access-token-value-123456", sub: "u1" });
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = [...kv.data.entries()][0];
    expect(stored?.[0]).not.toContain(id); // key is a hash of the id
    expect(stored?.[1].v).not.toContain("secret-access-token-value-123456");
    expect(await store.read(id)).toEqual({ accessToken: "secret-access-token-value-123456", sub: "u1" });
  });

  it("rejects malformed, unknown and destroyed ids", async () => {
    const { store } = setup();
    expect(await store.read(undefined)).toBeNull();
    expect(await store.read("short")).toBeNull();
    expect(await store.read("A".repeat(43))).toBeNull();
    const id = await store.create({ a: 1 });
    await store.destroy(id);
    expect(await store.read(id)).toBeNull();
    await store.destroy(undefined);
    await store.destroy("bad");
  });

  it("expires after the idle timeout and renews on replace, up to the absolute maximum", async () => {
    const { store, advance } = setup();
    const id = await store.create({ n: 1 });
    advance(1700);
    expect(await store.replace(id, { n: 2 })).toBe(true);
    advance(1700);
    expect(await store.read(id)).toEqual({ n: 2 }); // still alive because replace renewed it
    advance(1801);
    expect(await store.read(id)).toBeNull(); // idle timeout
    const id2 = await store.create({ n: 1 });
    for (let i = 0; i < 25; i += 1) {
      advance(1700);
      if (!(await store.replace(id2, { n: i }))) break;
    }
    advance(1700);
    expect(await store.read(id2)).toBeNull(); // beyond the 10 hour absolute lifetime, however active
  });

  it("does not replace a session that no longer exists", async () => {
    const { store } = setup();
    expect(await store.replace("A".repeat(43), { a: 1 })).toBe(false);
    expect(await store.replace("nope", { a: 1 })).toBe(false);
  });

  it("treats a payload sealed with a different key as no session", async () => {
    const clock = { now: new Date("2026-10-04T10:00:00Z") };
    const kv = memoryKv(clock);
    const a = createSessionStore({ kv, key, ttlSeconds: 60, maxLifetimeSeconds: 600, now: () => clock.now });
    const b = createSessionStore({
      kv,
      key: parseSessionKey(Buffer.alloc(32, 8).toString("base64")),
      ttlSeconds: 60,
      maxLifetimeSeconds: 600,
      now: () => clock.now,
    });
    const id = await a.create({ a: 1 });
    expect(await b.read(id)).toBeNull();
  });
});

describe("safeReturnTo (open redirect protection)", () => {
  it.each(["/", "/t/blacker", "/t/blacker/audit?entityType=tenant_setting", "/admin#x"])(
    "accepts %s",
    (v) => {
      expect(safeReturnTo(v, "/home")).toBe(v);
    },
  );
  it.each([
    undefined,
    null,
    "",
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "relative/path",
    "/ok\nSet-Cookie: x=1",
    `/${"a".repeat(600)}`,
  ])("rejects %j", (v) => {
    expect(safeReturnTo(v, "/home")).toBe("/home");
  });
});
