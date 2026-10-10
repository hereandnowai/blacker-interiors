import { assertUuid, type TenantTx } from "./client.js";

/**
 * Counted numbers per workspace (quotes, contracts, and later each series of invoices). A counter is one row of
 * `app.tenant_settings`: an object with the last number given out per period (a year, or a financial year).
 */
const PERIOD = /^[0-9]{4}$|^[0-9]{2}-[0-9]{2}$/;

/**
 * The next number of a period. The counter row is locked while it is read and advanced, so two documents started
 * at the same moment never get the same number; a number is used up even if the document is abandoned.
 */
export async function nextCounter(
  tx: TenantTx,
  tenantId: string,
  key: string,
  period: string,
): Promise<number> {
  assertUuid(tenantId);
  if (!PERIOD.test(period)) throw new Error("nextCounter: not a year or a financial year");
  await tx.$executeRaw`
    INSERT INTO app.tenant_settings(tenant_id, key, value)
    VALUES (${tenantId}::uuid, ${key}, '{}'::jsonb)
    ON CONFLICT (tenant_id, key) DO NOTHING`;
  const rows = await tx.$queryRaw<{ last: number | null }[]>`
    SELECT (value ->> ${period})::int AS last
      FROM app.tenant_settings WHERE key = ${key} FOR UPDATE`;
  const next = (rows[0]?.last ?? 0) + 1;
  await tx.$executeRaw`
    UPDATE app.tenant_settings
       SET value = jsonb_set(value, ARRAY[${period}], to_jsonb(${next}::int))
     WHERE key = ${key}`;
  return next;
}
