import type { Db, ResolvedTenant } from "@designos/db";
import type { Redis } from "ioredis";

export interface HostConfig {
  platform: string;
  staging: string;
  auth: string;
  customerFallback: string;
  extraPlatformHosts: readonly string[];
}

export type Resolution =
  | { kind: "platform"; path: string }
  | { kind: "tenant"; tenant: ResolvedTenant; source: "host" | "path"; path: string }
  | { kind: "not_found" };

/** Lower-cases, strips the port and trailing dot. Returns null for malformed hosts. */
export function normaliseHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const host = raw.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
  return host.length <= 253 && new RegExp(`^${label}(?:\\.${label})*$`).test(host) ? host : null;
}

const PATH_PREFIX = /^\/t\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\/.*)?$/;

/**
 * ADR-0001 resolution order:
 * 1. Platform or staging host: tenant from /t/<slug>, otherwise platform scope.
 * 2. Auth host and customer fallback host never resolve a tenant.
 * 3. Any other host: an active, verified custom hostname, else 404.
 * Only the Host header is trusted (cloudflared preserves it); X-Forwarded-Host is ignored.
 */
export class TenantResolver {
  constructor(
    private readonly db: Pick<Db, "resolveTenantByHost" | "resolveTenantBySlug">,
    private readonly hosts: HostConfig,
    private readonly cache?: Pick<Redis, "get" | "set">,
    private readonly ttlSeconds = 60,
  ) {}

  private isPlatformHost(host: string): boolean {
    const h = this.hosts;
    return host === h.platform || host === h.staging || h.extraPlatformHosts.includes(host);
  }

  private async cached(
    key: string,
    load: () => Promise<ResolvedTenant | null>,
  ): Promise<ResolvedTenant | null> {
    if (this.cache && this.ttlSeconds > 0) {
      try {
        const hit = await this.cache.get(key);
        if (hit !== null) return hit === "null" ? null : (JSON.parse(hit) as ResolvedTenant);
      } catch {
        // cache is an optimisation only
      }
    }
    const value = await load();
    if (this.cache && this.ttlSeconds > 0) {
      try {
        await this.cache.set(
          key,
          JSON.stringify(value),
          "EX",
          value ? this.ttlSeconds : Math.min(10, this.ttlSeconds),
        );
      } catch {
        // ignore cache write failures
      }
    }
    return value;
  }

  async resolve(rawHost: string | undefined, path: string): Promise<Resolution> {
    const host = normaliseHost(rawHost);
    if (!host) return { kind: "not_found" };
    if (this.isPlatformHost(host)) {
      const m = PATH_PREFIX.exec(path);
      if (!m) return { kind: "platform", path };
      const slug = m[1] ?? "";
      const tenant = await this.cached(`tenant:slug:${slug}`, () => this.db.resolveTenantBySlug(slug));
      return tenant ? { kind: "tenant", tenant, source: "path", path: m[3] ?? "/" } : { kind: "not_found" };
    }
    if (host === this.hosts.auth || host === this.hosts.customerFallback) return { kind: "not_found" };
    const tenant = await this.cached(`tenant:host:${host}`, () => this.db.resolveTenantByHost(host));
    return tenant ? { kind: "tenant", tenant, source: "host", path } : { kind: "not_found" };
  }
}
