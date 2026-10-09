import { sourceCostsSchema, type LeadSource, type SourceCosts } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Lead sources: what each costs per month, and how many leads each brought in a month and what became of them (PRD M1
 * "source ROI", P1-Q4; the full analytics module is Phase 6). Row-level security scopes every query to the tenant.
 */
export const SOURCE_COSTS_KEY = "crm.source_costs";

export async function sourceCosts(tx: TenantTx): Promise<SourceCosts> {
  const row = await tx.tenant_settings.findFirst({
    where: { key: SOURCE_COSTS_KEY },
    select: { value: true },
  });
  const parsed = sourceCostsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : {};
}

export async function saveSourceCosts(
  tx: TenantTx,
  o: { tenantId: string; costs: SourceCosts; userId: string | null },
): Promise<void> {
  assertUuid(o.tenantId);
  const value = sourceCostsSchema.parse(o.costs);
  await tx.tenant_settings.upsert({
    where: { tenant_id_key: { tenant_id: o.tenantId, key: SOURCE_COSTS_KEY } },
    update: { value },
    create: { tenant_id: o.tenantId, key: SOURCE_COSTS_KEY, value, created_by: o.userId },
    select: { id: true },
  });
}

export interface SourceCount {
  source: LeadSource;
  /** Leads created in the month, and where they stand today. */
  leads: number;
  won: number;
  lost: number;
  open: number;
}

/**
 * Leads created in a calendar month of the tenant's own clock, by source, with their status as of now. Sources that
 * brought no lead that month are left out.
 */
export async function leadsBySource(tx: TenantTx, month: string): Promise<SourceCount[]> {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new Error("leadsBySource: the month must look like 2026-10");
  const first = `${month}-01`;
  const rows = await tx.$queryRaw<
    { source: string; leads: number; won: number; lost: number; open: number }[]
  >`
    SELECT l.source, count(*)::int AS leads,
           (count(*) FILTER (WHERE l.status = 'won'))::int AS won,
           (count(*) FILTER (WHERE l.status = 'lost'))::int AS lost,
           (count(*) FILTER (WHERE l.status = 'open'))::int AS open
      FROM app.leads l
      JOIN platform.tenants t ON t.id = l.tenant_id
     WHERE l.created_at >= (${first}::date)::timestamp AT TIME ZONE t.timezone
       AND l.created_at < (${first}::date + interval '1 month') AT TIME ZONE t.timezone
     GROUP BY l.source
     ORDER BY count(*) DESC, l.source`;
  return rows.map((r) => ({ ...r, source: r.source as LeadSource }));
}
