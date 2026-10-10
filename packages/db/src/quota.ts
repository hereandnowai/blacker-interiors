import { assertUuid, type TenantTx } from "./client.js";

/**
 * Per-tenant quota counters (PRD 4.5: every free-tier quota is metered, capped per tenant and alerted at 80%). One row
 * per tenant, scope, key and period; the period is part of the key, so a daily quota starts a new row each day.
 */
export interface QuotaResult {
  /** False when the units would take the counter past its cap; nothing was counted. */
  allowed: boolean;
  used: number;
  cap: number;
  /** True exactly once per counter: on the call that takes it to 80% of the cap or beyond. */
  crossed80: boolean;
}

const NAME = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

/**
 * Counts `units` against the tenant's quota if they fit. The row is locked while it is checked, so concurrent callers
 * can never spend past the cap. `cap` comes from configuration and replaces the stored cap, so a changed limit applies
 * to the period that is already running.
 */
export async function consumeQuota(
  tx: TenantTx,
  o: { tenantId: string; scope: string; key: string; period: string; cap: number; units?: number },
): Promise<QuotaResult> {
  assertUuid(o.tenantId);
  const units = o.units ?? 1;
  for (const name of [o.scope, o.key, o.period])
    if (!NAME.test(name)) throw new Error(`Invalid quota name: ${name}`);
  if (!Number.isInteger(o.cap) || o.cap < 0 || !Number.isInteger(units) || units < 1)
    throw new Error("Quota cap and units must be whole numbers");
  await tx.$executeRaw`
    INSERT INTO platform.quota_counters(tenant_id, scope, key, period, cap)
    VALUES (${o.tenantId}::uuid, ${o.scope}, ${o.key}, ${o.period}, ${o.cap})
    ON CONFLICT (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, key, period)
    DO UPDATE SET cap = EXCLUDED.cap`;
  const rows = await tx.$queryRaw<{ used: bigint; alerted_80: boolean }[]>`
    SELECT used, alerted_80 FROM platform.quota_counters
     WHERE tenant_id = ${o.tenantId}::uuid AND scope = ${o.scope} AND key = ${o.key} AND period = ${o.period}
       FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new Error("consumeQuota: the counter is not visible in this tenant");
  const before = Number(row.used);
  if (before + units > o.cap) return { allowed: false, used: before, cap: o.cap, crossed80: false };
  const used = before + units;
  const crossed80 = !row.alerted_80 && used * 100 >= o.cap * 80;
  await tx.$executeRaw`
    UPDATE platform.quota_counters
       SET used = ${used}, alerted_80 = alerted_80 OR ${crossed80}, updated_at = now()
     WHERE tenant_id = ${o.tenantId}::uuid AND scope = ${o.scope} AND key = ${o.key} AND period = ${o.period}`;
  return { allowed: true, used, cap: o.cap, crossed80 };
}

/**
 * Counts `units` against an allowance that the whole installation shares (one account at a provider, for example the
 * e-mail relay's messages per day). Same rules as `consumeQuota`, on the row that belongs to no tenant; only the
 * platform role may touch it, so call this inside `db.asPlatform`.
 */
export async function consumePoolQuota(
  tx: TenantTx,
  o: { scope: string; key: string; period: string; cap: number; units?: number },
): Promise<QuotaResult> {
  const units = o.units ?? 1;
  for (const name of [o.scope, o.key, o.period])
    if (!NAME.test(name)) throw new Error(`Invalid quota name: ${name}`);
  if (!Number.isInteger(o.cap) || o.cap < 0 || !Number.isInteger(units) || units < 1)
    throw new Error("Quota cap and units must be whole numbers");
  await tx.$executeRaw`
    INSERT INTO platform.quota_counters(tenant_id, scope, key, period, cap)
    VALUES (NULL, ${o.scope}, ${o.key}, ${o.period}, ${o.cap})
    ON CONFLICT (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, key, period)
    DO UPDATE SET cap = EXCLUDED.cap`;
  const rows = await tx.$queryRaw<{ used: bigint; alerted_80: boolean }[]>`
    SELECT used, alerted_80 FROM platform.quota_counters
     WHERE tenant_id IS NULL AND scope = ${o.scope} AND key = ${o.key} AND period = ${o.period}
       FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new Error("consumePoolQuota: the shared counter is not visible to this role");
  const before = Number(row.used);
  if (before + units > o.cap) return { allowed: false, used: before, cap: o.cap, crossed80: false };
  const used = before + units;
  const crossed80 = !row.alerted_80 && used * 100 >= o.cap * 80;
  await tx.$executeRaw`
    UPDATE platform.quota_counters
       SET used = ${used}, alerted_80 = alerted_80 OR ${crossed80}, updated_at = now()
     WHERE tenant_id IS NULL AND scope = ${o.scope} AND key = ${o.key} AND period = ${o.period}`;
  return { allowed: true, used, cap: o.cap, crossed80 };
}
