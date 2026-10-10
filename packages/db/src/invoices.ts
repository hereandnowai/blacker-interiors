import {
  contractValueSchema,
  type ContractValue,
  type InvoiceDetails,
  type InvoiceKind,
  type InvoiceStatus,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Invoices (PRD M10, Phase 4 S5). An invoice is raised for a milestone of a signed contract. This module only
 * stores and reads: its amounts are worked out by `packages/calc` in the API and handed in. Row-level security
 * scopes every query to the tenant; which projects a user may see is the caller's rule.
 */
export const invoiceCounterKey = (kind: InvoiceKind): string => `billing.counter.${kind}`;

export interface InvoiceRow {
  id: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  /** Given when the invoice is issued; null while it is a draft. */
  number: string | null;
  projectId: string;
  contractId: string;
  contractNumber: string;
  milestoneIndex: number;
  label: string;
  currency: string;
  amounts: ContractValue;
  totalMinor: number;
  /** The part of the invoice that is held back until handover (retention); nothing when the contract holds none. */
  retentionMinor: number;
  issueDate: string | null;
  dueDate: string | null;
  /** What the document says besides its amounts, as it stood when it was issued; empty for a draft. */
  details: Partial<InvoiceDetails>;
  notes: string | null;
  issuedAt: Date | null;
  issuedBy: string | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
}

interface Raw {
  id: string;
  kind: string;
  status: string;
  number: string | null;
  project_id: string;
  contract_id: string;
  contract_number: string;
  milestone_index: number;
  label: string;
  currency: string;
  amounts: unknown;
  total_minor: bigint;
  retention_minor: bigint;
  issue_date: string | null;
  due_date: string | null;
  details: Partial<InvoiceDetails>;
  notes: string | null;
  issued_at: Date | null;
  issued_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  created_at: Date;
  created_by: string | null;
  updated_at: Date;
}

const toRow = (r: Raw): InvoiceRow => ({
  id: r.id,
  kind: r.kind as InvoiceKind,
  status: r.status as InvoiceStatus,
  number: r.number,
  projectId: r.project_id,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  milestoneIndex: r.milestone_index,
  label: r.label,
  currency: r.currency.trim(),
  // What is kept was checked when it was written; something else in its place is a fault worth stopping at.
  amounts: contractValueSchema.parse(r.amounts),
  totalMinor: Number(r.total_minor),
  retentionMinor: Number(r.retention_minor),
  issueDate: r.issue_date,
  dueDate: r.due_date,
  details: r.details,
  notes: r.notes,
  issuedAt: r.issued_at,
  issuedBy: r.issued_by,
  cancelledAt: r.cancelled_at,
  cancelledBy: r.cancelled_by,
  cancelReason: r.cancel_reason,
  createdAt: r.created_at,
  createdBy: r.created_by,
  updatedAt: r.updated_at,
});

/** Invoices in the order they were raised: one by id, those of a project, or those of a contract. */
export async function findInvoices(
  tx: TenantTx,
  filter: { id?: string; projectId?: string; contractId?: string } = {},
): Promise<InvoiceRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "invoice id");
    where.push(Prisma.sql`i.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`i.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.contractId) {
    assertUuid(filter.contractId, "contract id");
    where.push(Prisma.sql`i.contract_id = ${filter.contractId}::uuid`);
  }
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT i.id, i.kind, i.status, i.number, i.project_id, i.contract_id, c.number AS contract_number,
           i.milestone_index, i.label, i.currency, i.amounts, i.total_minor, i.retention_minor,
           i.issue_date::text AS issue_date,
           i.due_date::text AS due_date, i.details, i.notes, i.issued_at, i.issued_by, i.cancelled_at,
           i.cancelled_by, i.cancel_reason, i.created_at, i.created_by, i.updated_at
      FROM app.invoices i
      JOIN app.contracts c ON c.tenant_id = i.tenant_id AND c.id = i.contract_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY i.created_at, i.id
     LIMIT 1000`;
  return rows.map(toRow);
}

/**
 * Raises an invoice in draft for a milestone of a contract. Returns null when that milestone already has an
 * invoice of this kind in force (one that is neither cancelled nor credited): the caller says so.
 */
export async function createInvoice(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    contractId: string;
    kind: InvoiceKind;
    milestoneIndex: number;
    label: string;
    currency: string;
    amounts: ContractValue;
    /** The milestone's share of the contract's retention; nothing when left out. */
    retentionMinor?: number;
  },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId);
  assertUuid(o.projectId, "project id");
  assertUuid(o.contractId, "contract id");
  if (o.userId) assertUuid(o.userId, "user id");
  const amounts = contractValueSchema.parse(o.amounts);
  const made = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.invoices(tenant_id, project_id, contract_id, kind, milestone_index, label, currency, amounts,
                             total_minor, retention_minor, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.contractId}::uuid, ${o.kind}, ${o.milestoneIndex}::int,
            ${o.label}, ${o.currency}, ${JSON.stringify(amounts)}::jsonb, ${amounts.totalMinor}::bigint,
            ${o.retentionMinor ?? 0}::bigint, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, contract_id, kind, milestone_index) WHERE status NOT IN ('cancelled','credited')
    DO NOTHING
    RETURNING id`;
  return made[0] ?? null;
}

/**
 * Issues a draft: gives it the next number of its series in the financial year its date falls in (through
 * `number`, which is handed the count), its dates, and what the document says. Null when it is not a draft (any
 * more). The number is taken only if the invoice is in fact issued: a refused attempt leaves no gap.
 */
export async function issueInvoice(
  tx: TenantTx,
  o: {
    tenantId: string;
    id: string;
    userId: string | null;
    /** The financial year the issue date falls in, as it is written in a number: "26-27" or "2026". */
    period: string;
    number: (sequence: number) => string;
    issueDate: string;
    dueDate: string;
    details: InvoiceDetails;
    notes: string | null;
  },
): Promise<{ number: string } | null> {
  assertUuid(o.tenantId);
  assertUuid(o.id, "invoice id");
  if (o.userId) assertUuid(o.userId, "user id");
  // The draft is locked first, so that two people issuing it at once take one number between them.
  const drafts = await tx.$queryRaw<{ kind: string }[]>`
    SELECT kind FROM app.invoices WHERE id = ${o.id}::uuid AND status = 'draft' FOR UPDATE`;
  const draft = drafts[0];
  if (!draft) return null;
  const sequence = await nextCounter(tx, o.tenantId, invoiceCounterKey(draft.kind as InvoiceKind), o.period);
  const number = o.number(sequence);
  await tx.$executeRaw`
    UPDATE app.invoices
       SET status = 'issued', number = ${number}, issue_date = ${o.issueDate}::date, due_date = ${o.dueDate}::date,
           details = ${JSON.stringify(o.details)}::jsonb, notes = ${o.notes}, issued_at = now(),
           issued_by = ${o.userId}::uuid
     WHERE id = ${o.id}::uuid`;
  return { number };
}

/** Cancels an invoice that is in one of the states in `from`, with the reason. False when it is in none of them. */
export async function cancelInvoice(
  tx: TenantTx,
  o: { id: string; from: readonly InvoiceStatus[]; userId: string | null; reason: string },
): Promise<boolean> {
  assertUuid(o.id, "invoice id");
  if (o.userId) assertUuid(o.userId, "user id");
  const cancelled = await tx.$executeRaw`
    UPDATE app.invoices
       SET status = 'cancelled', cancelled_at = now(), cancelled_by = ${o.userId}::uuid, cancel_reason = ${o.reason}
     WHERE id = ${o.id}::uuid AND status IN (${Prisma.join([...o.from])})`;
  return cancelled > 0;
}

/** Removes an invoice that was never issued. False when it is not a draft (any more). */
export async function deleteInvoice(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "invoice id");
  const gone = await tx.$executeRaw`DELETE FROM app.invoices WHERE id = ${id}::uuid AND status = 'draft'`;
  return gone > 0;
}
