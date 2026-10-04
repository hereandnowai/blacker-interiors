import { describe, expect, it } from "vitest";
import {
  consumeMagicLink,
  hashToken,
  issueMagicLink,
  MagicLinkError,
  type MagicLinkRecord,
  type MagicLinkStore,
} from "../src/magic-link.js";

function memoryStore(): MagicLinkStore & { rows: Map<string, MagicLinkRecord & { consumed: boolean }> } {
  const rows = new Map<string, MagicLinkRecord & { consumed: boolean }>();
  return {
    rows,
    insert: (r) => {
      rows.set(r.tokenHash, {
        id: `id-${String(rows.size)}`,
        tenantId: "t1",
        subject: r.subject,
        purpose: r.purpose,
        host: r.host,
        expiresAt: r.expiresAt,
        consumed: false,
      });
      return Promise.resolve();
    },
    consume: (hash, now) => {
      const row = rows.get(hash);
      if (!row || row.consumed || row.expiresAt <= now) return Promise.resolve(null);
      row.consumed = true;
      return Promise.resolve(row);
    },
    status: (hash, now) => {
      const row = rows.get(hash);
      if (!row) return Promise.resolve("unknown");
      return Promise.resolve(row.consumed ? "used" : row.expiresAt <= now ? "expired" : "unknown");
    },
  };
}

const T0 = new Date("2026-10-04T10:00:00Z");

describe("magic links", () => {
  it("issues a 256-bit token and stores only its hash", async () => {
    const store = memoryStore();
    const { token, expiresAt } = await issueMagicLink(store, {
      subject: "client-1",
      purpose: "portal_login",
      host: "Design.Example.Test:443",
      now: T0,
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt).toEqual(new Date("2026-10-04T10:15:00Z"));
    expect([...store.rows.keys()]).toEqual([hashToken(token)]);
    expect(JSON.stringify([...store.rows.values()])).not.toContain(token);
    expect([...store.rows.values()][0]?.host).toBe("design.example.test");
  });

  it("consumes once on the right host", async () => {
    const store = memoryStore();
    const { token } = await issueMagicLink(store, {
      subject: "client-1",
      purpose: "portal_login",
      host: "design.example.test",
      now: T0,
    });
    const rec = await consumeMagicLink(store, {
      token,
      host: "DESIGN.example.test:443",
      now: new Date(T0.getTime() + 60_000),
    });
    expect(rec).toMatchObject({ subject: "client-1", purpose: "portal_login" });
    await expect(
      consumeMagicLink(store, { token, host: "design.example.test", now: new Date(T0.getTime() + 61_000) }),
    ).rejects.toMatchObject({ code: "used" });
  });

  it("rejects expired links", async () => {
    const store = memoryStore();
    const { token } = await issueMagicLink(store, {
      subject: "c",
      purpose: "p",
      host: "h.example",
      now: T0,
      ttlSeconds: 60,
    });
    await expect(
      consumeMagicLink(store, { token, host: "h.example", now: new Date(T0.getTime() + 61_000) }),
    ).rejects.toMatchObject({ code: "expired" });
  });

  it("burns a link presented on a different host, so a relayed link is useless afterwards", async () => {
    const store = memoryStore();
    const { token } = await issueMagicLink(store, {
      subject: "c",
      purpose: "p",
      host: "design.a.example",
      now: T0,
    });
    await expect(consumeMagicLink(store, { token, host: "design.b.example", now: T0 })).rejects.toMatchObject(
      { code: "host_mismatch" },
    );
    await expect(consumeMagicLink(store, { token, host: "design.a.example", now: T0 })).rejects.toMatchObject(
      { code: "used" },
    );
  });

  it("rejects malformed and unknown tokens without touching the store", async () => {
    const store = memoryStore();
    await expect(
      consumeMagicLink(store, { token: "short", host: "h.example", now: T0 }),
    ).rejects.toBeInstanceOf(MagicLinkError);
    await expect(
      consumeMagicLink(store, { token: "A".repeat(43), host: "h.example", now: T0 }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("lets only one of many concurrent consumers win", async () => {
    const store = memoryStore();
    const { token } = await issueMagicLink(store, { subject: "c", purpose: "p", host: "h.example", now: T0 });
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => consumeMagicLink(store, { token, host: "h.example", now: T0 })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});
