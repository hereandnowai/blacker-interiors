import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "./generated/client.js";

export type TenantTx = Prisma.TransactionClient;

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, what = "tenant id"): void {
  if (!uuidRe.test(value)) throw new Error(`Invalid ${what}`);
}

export interface DbOptions {
  /** URL for the runtime role `designos_app` (no BYPASSRLS). */
  appUrl: string;
  /** URL for `designos_platform` (BYPASSRLS): super admin and cross-tenant jobs only, every use needs a reason. */
  platformUrl: string;
  onPlatformUse?: (reason: string) => void;
}

export interface ResolvedTenant {
  id: string;
  slug: string;
}

export interface UserTenant {
  id: string;
  slug: string;
  name: string;
  defaultLocale: string;
  roleKey: string;
}

export interface ResolvedUser {
  id: string;
  email: string;
  platformRole: "super_admin" | "support_agent" | null;
}

/**
 * The only way application code reaches the database (ADR-0001). The bare PrismaClient is never exported;
 * ESLint bans importing @prisma/client outside this package.
 */
export function createDb(options: DbOptions) {
  // The pg adapter reads `timestamptz` text as if the session were in UTC, so every connection is pinned to UTC:
  // on a server set to another zone, raw queries would otherwise return instants shifted by that zone's offset.
  const utc = "-c TimeZone=UTC";
  const app = new PrismaClient({ adapter: new PrismaPg({ connectionString: options.appUrl, options: utc }) });
  const platformClient = new PrismaClient({
    adapter: new PrismaPg({ connectionString: options.platformUrl, options: utc }),
  });

  /** Runs `fn` in a transaction whose first statement pins the tenant (transaction-local, PgBouncer safe). */
  async function withTenant<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    assertUuid(tenantId);
    return app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }

  /** Cross-tenant access for platform jobs. Requires a human-readable reason; callers also write an audit event. */
  async function asPlatform<T>(reason: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    if (reason.trim().length < 5) throw new Error("A reason is required for platform-role database access");
    options.onPlatformUse?.(reason);
    return platformClient.$transaction(async (tx) => fn(tx));
  }

  async function resolveTenantByHost(host: string): Promise<ResolvedTenant | null> {
    const rows = await app.$queryRaw<
      ResolvedTenant[]
    >`SELECT id, slug FROM platform.resolve_tenant_by_host(${host})`;
    return rows[0] ?? null;
  }

  async function resolveTenantBySlug(slug: string): Promise<ResolvedTenant | null> {
    const rows = await app.$queryRaw<
      ResolvedTenant[]
    >`SELECT id, slug FROM platform.resolve_tenant_by_slug(${slug})`;
    return rows[0] ?? null;
  }

  /**
   * Maps a verified token subject to a user (linking by verified email on first login). Returns null for unknown users:
   * accounts are provisioned by invitation, never created implicitly by logging in.
   */
  async function resolveUserForLogin(
    sub: string,
    email: string,
    emailVerified: boolean,
  ): Promise<ResolvedUser | null> {
    const rows = await app.$queryRaw<{ id: string; email: string }[]>`
      SELECT id, email FROM platform.resolve_user_for_login(${sub}, ${email}, ${emailVerified})`;
    const user = rows[0];
    if (!user) return null;
    const role = await app.$queryRaw<
      { role: string | null }[]
    >`SELECT platform.platform_role_of(${user.id}::uuid) AS role`;
    const r = role[0]?.role ?? null;
    return {
      id: user.id,
      email: user.email,
      platformRole: r === "super_admin" || r === "support_agent" ? r : null,
    };
  }

  async function tenantsOfUser(userId: string): Promise<UserTenant[]> {
    assertUuid(userId, "user id");
    const rows = await app.$queryRaw<
      { id: string; slug: string; name: string; default_locale: string; role_key: string }[]
    >`
      SELECT id, slug, name, default_locale, role_key FROM platform.tenants_of_user(${userId}::uuid)`;
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      defaultLocale: r.default_locale,
      roleKey: r.role_key,
    }));
  }

  async function ping(): Promise<boolean> {
    const rows = await app.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    return rows[0]?.ok === 1;
  }

  async function close(): Promise<void> {
    await Promise.all([app.$disconnect(), platformClient.$disconnect()]);
  }

  return {
    withTenant,
    asPlatform,
    resolveTenantByHost,
    resolveTenantBySlug,
    resolveUserForLogin,
    tenantsOfUser,
    ping,
    close,
  };
}

export type Db = ReturnType<typeof createDb>;
export { Prisma };
