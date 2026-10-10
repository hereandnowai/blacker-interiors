import {
  contractDocumentSchema,
  contractScheduleSchema,
  contractValueSchema,
  EMPTY_CONTRACT_DOCUMENT,
  type ContractDocumentContent,
  type ContractSchedule,
  type ContractStatus,
  type ContractValue,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Contracts (PRD M9, Phase 4 S2). A contract is made from an accepted version of a quote and keeps a copy of what
 * was agreed: the value taken apart as the engine worked it out, and the payment schedule. This module only stores
 * and reads; the API works the figures out with `packages/calc` and hands them in. Row-level security scopes every
 * query to the tenant; which projects a user may see is the caller's rule.
 */
export const CONTRACT_COUNTER_KEY = "contracts.counter";

export interface ContractRow {
  id: string;
  number: string;
  title: string | null;
  status: ContractStatus;
  projectId: string;
  quoteId: string;
  quoteNumber: string;
  quoteVersionId: string;
  quoteVersionNo: number;
  currency: string;
  value: ContractValue;
  totalMinor: number;
  schedule: ContractSchedule;
  /** Percent held back from each invoice until handover, with two decimals ("5.00"). */
  retentionPercent: string;
  /** When the retention was released (it then falls due on every invoice), and by whom; null while it is held. */
  retentionReleasedAt: Date | null;
  retentionReleasedBy: string | null;
  /** The contract's wording. Its merge fields are still to be filled in until `mergedAt` is set. */
  document: ContractDocumentContent;
  mergedAt: Date | null;
  sentAt: Date | null;
  sentBy: string | null;
  signedAt: Date | null;
  signedByName: string | null;
  signedRecordedBy: string | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
}

interface Raw {
  id: string;
  number: string;
  title: string | null;
  status: string;
  project_id: string;
  quote_id: string;
  quote_number: string;
  quote_version_id: string;
  quote_version_no: number;
  currency: string;
  value: unknown;
  total_minor: bigint;
  schedule: unknown;
  retention_percent: string;
  retention_released_at: Date | null;
  retention_released_by: string | null;
  document: unknown;
  merged_at: Date | null;
  sent_at: Date | null;
  sent_by: string | null;
  signed_at: Date | null;
  signed_by_name: string | null;
  signed_recorded_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  created_at: Date;
  created_by: string | null;
  updated_at: Date;
}

const toRow = (r: Raw): ContractRow => ({
  id: r.id,
  number: r.number,
  title: r.title,
  status: r.status as ContractStatus,
  projectId: r.project_id,
  quoteId: r.quote_id,
  quoteNumber: r.quote_number,
  quoteVersionId: r.quote_version_id,
  quoteVersionNo: r.quote_version_no,
  currency: r.currency.trim(),
  // What is kept was checked when it was written; something else in its place is a fault worth stopping at.
  value: contractValueSchema.parse(r.value),
  totalMinor: Number(r.total_minor),
  schedule: contractScheduleSchema.parse(r.schedule),
  retentionPercent: r.retention_percent,
  retentionReleasedAt: r.retention_released_at,
  retentionReleasedBy: r.retention_released_by,
  document: contractDocumentSchema.parse(r.document),
  mergedAt: r.merged_at,
  sentAt: r.sent_at,
  sentBy: r.sent_by,
  signedAt: r.signed_at,
  signedByName: r.signed_by_name,
  signedRecordedBy: r.signed_recorded_by,
  cancelledAt: r.cancelled_at,
  cancelledBy: r.cancelled_by,
  cancelReason: r.cancel_reason,
  createdAt: r.created_at,
  createdBy: r.created_by,
  updatedAt: r.updated_at,
});

/** The next contract number of a year for the workspace (see `nextCounter`). */
export async function nextContractSequence(tx: TenantTx, tenantId: string, year: number): Promise<number> {
  if (!Number.isInteger(year) || year < 2000 || year > 9999)
    throw new Error("nextContractSequence: not a year");
  return nextCounter(tx, tenantId, CONTRACT_COUNTER_KEY, String(year));
}

/** Contracts, newest first: one by id, those of a project, or those of a quote. */
export async function findContracts(
  tx: TenantTx,
  filter: { id?: string; projectId?: string; quoteId?: string } = {},
): Promise<ContractRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "contract id");
    where.push(Prisma.sql`c.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`c.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.quoteId) {
    assertUuid(filter.quoteId, "quote id");
    where.push(Prisma.sql`c.quote_id = ${filter.quoteId}::uuid`);
  }
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT c.id, c.number, c.title, c.status, c.project_id, c.quote_id, q.number AS quote_number,
           c.quote_version_id, v.version_no AS quote_version_no, c.currency, c.value, c.total_minor, c.schedule,
           c.retention_percent::text AS retention_percent, c.retention_released_at,
           c.retention_released_by, c.document, c.merged_at, c.sent_at, c.sent_by, c.signed_at, c.signed_by_name,
           c.signed_recorded_by, c.cancelled_at, c.cancelled_by, c.cancel_reason, c.created_at, c.created_by,
           c.updated_at
      FROM app.contracts c
      JOIN app.quotes q ON q.tenant_id = c.tenant_id AND q.id = c.quote_id
      JOIN app.quote_versions v ON v.tenant_id = c.tenant_id AND v.id = c.quote_version_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY c.created_at DESC, c.id
     LIMIT 500`;
  return rows.map(toRow);
}

/**
 * Makes a contract in draft from a version of a quote. Returns null when the quote already has a contract in force
 * (one that is not cancelled): the caller says so.
 */
export async function createContract(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    quoteId: string;
    quoteVersionId: string;
    number: string;
    title: string | null;
    currency: string;
    value: ContractValue;
    schedule: ContractSchedule;
    /** The wording it starts with (a copy of a template); none when left out. */
    document?: ContractDocumentContent;
  },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId);
  assertUuid(o.projectId, "project id");
  assertUuid(o.quoteId, "quote id");
  assertUuid(o.quoteVersionId, "version id");
  if (o.userId) assertUuid(o.userId, "user id");
  const value = contractValueSchema.parse(o.value);
  const schedule = contractScheduleSchema.parse(o.schedule);
  const document = contractDocumentSchema.parse(o.document ?? EMPTY_CONTRACT_DOCUMENT);
  const made = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.contracts(tenant_id, project_id, quote_id, quote_version_id, number, title, currency, value,
                              total_minor, schedule, document, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.quoteId}::uuid, ${o.quoteVersionId}::uuid, ${o.number},
            ${o.title}, ${o.currency}, ${JSON.stringify(value)}::jsonb, ${value.totalMinor}::bigint,
            ${JSON.stringify(schedule)}::jsonb, ${JSON.stringify(document)}::jsonb, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, quote_id) WHERE status <> 'cancelled' DO NOTHING
    RETURNING id`;
  return made[0] ?? null;
}

/** Changes what can still be changed on a draft. False when the contract is not a draft (any more). */
export async function updateContract(
  tx: TenantTx,
  id: string,
  change: { title?: string | null; retentionPercent?: string; document?: ContractDocumentContent },
): Promise<boolean> {
  assertUuid(id, "contract id");
  const set: Prisma.Sql[] = [];
  if (change.title !== undefined) set.push(Prisma.sql`title = ${change.title}`);
  if (change.retentionPercent !== undefined)
    set.push(Prisma.sql`retention_percent = ${change.retentionPercent}::numeric`);
  if (change.document !== undefined)
    set.push(Prisma.sql`document = ${JSON.stringify(contractDocumentSchema.parse(change.document))}::jsonb`);
  if (set.length === 0) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.contracts WHERE id = ${id}::uuid AND status = 'draft'`;
    return rows.length > 0;
  }
  const changed = await tx.$executeRaw`
    UPDATE app.contracts SET ${Prisma.join(set, ", ")} WHERE id = ${id}::uuid AND status = 'draft'`;
  return changed > 0;
}

/**
 * Moves a contract from one of the states in `from` to `to` and records who did it. False when the contract is
 * not in one of those states (any more): someone else moved it first.
 */
export async function moveContract(
  tx: TenantTx,
  o: {
    id: string;
    from: readonly ContractStatus[];
    to: Exclude<ContractStatus, "draft">;
    userId: string | null;
    /** `signed`: who signed for the client, and when. */
    signedByName?: string;
    signedAt?: Date;
    /** `cancelled`: why. */
    reason?: string;
    /** Going out (`sent`, `signed`): the wording with its merge fields filled in, kept from now on. */
    merged?: ContractDocumentContent;
  },
): Promise<boolean> {
  assertUuid(o.id, "contract id");
  if (o.userId) assertUuid(o.userId, "user id");
  const set: Prisma.Sql[] = [Prisma.sql`status = ${o.to}`];
  if (o.merged && o.to !== "cancelled") {
    // Only once: a contract that was sent keeps the wording it was sent with when it is signed.
    const merged = JSON.stringify(contractDocumentSchema.parse(o.merged));
    set.push(
      Prisma.sql`document = CASE WHEN merged_at IS NULL THEN ${merged}::jsonb ELSE document END`,
      Prisma.sql`merged_at = coalesce(merged_at, now())`,
    );
  }
  if (o.to === "sent") set.push(Prisma.sql`sent_at = now()`, Prisma.sql`sent_by = ${o.userId}::uuid`);
  if (o.to === "signed") {
    if (!o.signedByName) throw new Error("moveContract: a signed contract names who signed");
    set.push(
      Prisma.sql`signed_at = ${o.signedAt ?? new Date()}::timestamptz`,
      Prisma.sql`signed_by_name = ${o.signedByName}`,
      Prisma.sql`signed_recorded_by = ${o.userId}::uuid`,
    );
  }
  if (o.to === "cancelled") {
    set.push(
      Prisma.sql`cancelled_at = now()`,
      Prisma.sql`cancelled_by = ${o.userId}::uuid`,
      Prisma.sql`cancel_reason = ${o.reason ?? null}`,
    );
  }
  const moved = await tx.$executeRaw`
    UPDATE app.contracts SET ${Prisma.join(set, ", ")}
     WHERE id = ${o.id}::uuid AND status IN (${Prisma.join([...o.from])})`;
  return moved > 0;
}

/** Removes a contract that never went out. False when it is not a draft (any more). */
export async function deleteContract(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "contract id");
  const gone = await tx.$executeRaw`DELETE FROM app.contracts WHERE id = ${id}::uuid AND status = 'draft'`;
  return gone > 0;
}

/**
 * Releases a signed contract's retention: what was held back on its invoices falls due from now on. False when
 * the contract is not signed, holds nothing back, or has released it before.
 */
export async function releaseRetention(
  tx: TenantTx,
  o: { id: string; userId: string | null },
): Promise<boolean> {
  assertUuid(o.id, "contract id");
  if (o.userId) assertUuid(o.userId, "user id");
  const released = await tx.$executeRaw`
    UPDATE app.contracts SET retention_released_at = now(), retention_released_by = ${o.userId}::uuid
     WHERE id = ${o.id}::uuid AND status = 'signed' AND retention_percent > 0 AND retention_released_at IS NULL`;
  return released > 0;
}
