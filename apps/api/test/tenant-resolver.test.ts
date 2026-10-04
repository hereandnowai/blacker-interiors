import { describe, expect, it, vi } from "vitest";
import { normaliseHost, TenantResolver } from "../src/tenancy/tenant-resolver.js";

const hosts = {
  platform: "designos.example.test",
  staging: "designos-staging.example.test",
  auth: "designos-auth.example.test",
  customerFallback: "customers.example.test",
  extraPlatformHosts: ["localhost"],
};
const A = { id: "11111111-1111-4111-8111-111111111111", slug: "alpha" };

function make(opts: { bySlug?: typeof A | null; byHost?: typeof A | null } = {}) {
  const db = {
    resolveTenantBySlug: vi.fn(() => Promise.resolve(opts.bySlug ?? null)),
    resolveTenantByHost: vi.fn(() => Promise.resolve(opts.byHost ?? null)),
  };
  return { db, resolver: new TenantResolver(db, hosts) };
}

describe("normaliseHost", () => {
  it("lower-cases, strips port and trailing dot", () => {
    expect(normaliseHost("Design.Example.Test:443")).toBe("design.example.test");
    expect(normaliseHost("design.example.test.")).toBe("design.example.test");
  });
  it("rejects missing or malformed hosts", () => {
    for (const bad of [undefined, "", "bad host", "a/b", "<script>", "-x.example", "x..y"]) {
      expect(normaliseHost(bad)).toBeNull();
    }
  });
});

describe("TenantResolver (PRD 12.3)", () => {
  it("resolves /t/<slug> on the platform and staging hosts and strips the prefix", async () => {
    const { resolver } = make({ bySlug: A });
    expect(await resolver.resolve("designos.example.test", "/t/alpha/tenant")).toEqual({
      kind: "tenant",
      tenant: A,
      source: "path",
      path: "/tenant",
    });
    expect(await resolver.resolve("designos-staging.example.test", "/t/alpha")).toEqual({
      kind: "tenant",
      tenant: A,
      source: "path",
      path: "/",
    });
    expect(await resolver.resolve("localhost:3001", "/t/alpha/me")).toMatchObject({
      kind: "tenant",
      path: "/me",
    });
  });

  it("treats platform paths without a slug as platform scope", async () => {
    const { resolver, db } = make();
    expect(await resolver.resolve("designos.example.test", "/platform/tenants")).toEqual({
      kind: "platform",
      path: "/platform/tenants",
    });
    expect(db.resolveTenantBySlug).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown slug", async () => {
    expect((await make().resolver.resolve("designos.example.test", "/t/ghost/me")).kind).toBe("not_found");
  });

  it("resolves a verified custom hostname and ignores /t/ on it (no cross-tenant by path)", async () => {
    const { resolver, db } = make({ byHost: A });
    expect(await resolver.resolve("Design.Alpha.Test", "/t/other/me")).toEqual({
      kind: "tenant",
      tenant: A,
      source: "host",
      path: "/t/other/me",
    });
    expect(db.resolveTenantBySlug).not.toHaveBeenCalled();
  });

  it("returns 404 for unverified or unknown hostnames", async () => {
    expect((await make({ byHost: null }).resolver.resolve("pending.alpha.test", "/me")).kind).toBe(
      "not_found",
    );
  });

  it("never resolves a tenant on the auth host or the customer fallback origin", async () => {
    const { resolver, db } = make({ byHost: A, bySlug: A });
    expect((await resolver.resolve("customers.example.test", "/me")).kind).toBe("not_found");
    expect((await resolver.resolve("designos-auth.example.test", "/t/alpha/me")).kind).toBe("not_found");
    expect(db.resolveTenantByHost).not.toHaveBeenCalled();
  });

  it("caches positive and negative results and survives cache failures", async () => {
    const store = new Map<string, string>();
    const cache = {
      get: vi.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
      set: vi.fn((k: string, v: string) => {
        store.set(k, v);
        return Promise.resolve("OK" as const);
      }),
    };
    const db = {
      resolveTenantBySlug: vi.fn(() => Promise.resolve(A)),
      resolveTenantByHost: vi.fn(() => Promise.resolve(null)),
    };
    const resolver = new TenantResolver(db, hosts, cache, 60);
    await resolver.resolve("designos.example.test", "/t/alpha");
    await resolver.resolve("designos.example.test", "/t/alpha");
    expect(db.resolveTenantBySlug).toHaveBeenCalledTimes(1);
    await resolver.resolve("nope.example", "/");
    await resolver.resolve("nope.example", "/");
    expect(db.resolveTenantByHost).toHaveBeenCalledTimes(1);

    const broken = {
      get: () => Promise.reject(new Error("down")),
      set: () => Promise.reject(new Error("down")),
    };
    const r2 = new TenantResolver(db, hosts, broken, 60);
    expect((await r2.resolve("designos.example.test", "/t/alpha")).kind).toBe("tenant");
  });
});
