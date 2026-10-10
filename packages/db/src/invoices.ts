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

/** An issued tax invoice with what settles it summed up, and whose it is: a row of the list of what is due. */
export interface InvoiceBalanceRow {
  id: string;
  number: string;
  status: InvoiceStatus;
  projectId: string;
  projectName: string;
  clientName: string;
  contractId: string;
  contractNumber: string;
  label: string;
  currency: string;
  issueDate: string;
  dueDate: string | null;
  totalMinor: number;
  /** What its credit notes took back (an amount of more than nothing), and what was paid (voided payments left out). */
  creditedMinor: number;
  paidMinor: number;
  /** Its share of the contract's retention while that is still held; nothing once it is released. */
  retentionHeldMinor: number;
}

/**
 * Issued tax invoices with their payments and credit notes summed up: those that are still open (issued or partly
 * paid) unless `all` asks for the paid ones too. `memberUserId` applies the record-level rule for people who only
 * see the projects they are on; `projectId` and `contractId` keep to one project or one contract. Oldest due date
 * first.
 */
export async function findInvoiceBalances(
  tx: TenantTx,
  filter: { memberUserId?: string; all?: boolean; projectId?: string; contractId?: string } = {},
): Promise<InvoiceBalanceRow[]> {
  if (filter.memberUserId) assertUuid(filter.memberUserId, "user id");
  if (filter.projectId) assertUuid(filter.projectId, "project id");
  if (filter.contractId) assertUuid(filter.contractId, "contract id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      status: string;
      project_id: string;
      project_name: string;
      client_name: string;
      contract_id: string;
      contract_number: string;
      label: string;
      currency: string;
      issue_date: string;
      due_date: string | null;
      total_minor: bigint;
      credited_minor: bigint;
      paid_minor: bigint;
      retention_held_minor: bigint;
    }[]
  >`
    SELECT i.id, i.number, i.status, i.project_id, p.name AS project_name, cl.name AS client_name,
           i.contract_id, c.number AS contract_number, i.label, i.currency, i.issue_date::text AS issue_date,
           i.due_date::text AS due_date, i.total_minor,
           coalesce((SELECT -sum(n.total_minor) FROM app.credit_notes n
                      WHERE n.tenant_id = i.tenant_id AND n.invoice_id = i.id), 0)::bigint AS credited_minor,
           coalesce((SELECT sum(pay.amount_minor) FROM app.payments pay
                      WHERE pay.tenant_id = i.tenant_id AND pay.invoice_id = i.id AND pay.voided_at IS NULL),
                    0)::bigint AS paid_minor,
           CASE WHEN c.retention_released_at IS NULL THEN i.retention_minor ELSE 0 END AS retention_held_minor
      FROM app.invoices i
      JOIN app.contracts c ON c.tenant_id = i.tenant_id AND c.id = i.contract_id
      JOIN app.projects p ON p.tenant_id = i.tenant_id AND p.id = i.project_id
      JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
     WHERE i.kind = 'tax_invoice'
       AND ${filter.all ? Prisma.sql`i.status IN ('issued','part_paid','paid')` : Prisma.sql`i.status IN ('issued','part_paid')`}
       AND ${
         filter.memberUserId
           ? Prisma.sql`EXISTS (SELECT 1 FROM app.project_members pm
                                 WHERE pm.tenant_id = i.tenant_id AND pm.project_id = i.project_id
                                   AND pm.user_id = ${filter.memberUserId}::uuid)`
           : Prisma.sql`true`
       }
       AND ${filter.projectId ? Prisma.sql`i.project_id = ${filter.projectId}::uuid` : Prisma.sql`true`}
       AND ${filter.contractId ? Prisma.sql`i.contract_id = ${filter.contractId}::uuid` : Prisma.sql`true`}
     ORDER BY i.due_date NULLS LAST, i.issue_date, i.id
     LIMIT 2000`;
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status as InvoiceStatus,
    projectId: r.project_id,
    projectName: r.project_name,
    clientName: r.client_name,
    contractId: r.contract_id,
    contractNumber: r.contract_number,
    label: r.label,
    currency: r.currency.trim(),
    issueDate: r.issue_date,
    dueDate: r.due_date,
    totalMinor: Number(r.total_minor),
    creditedMinor: Number(r.credited_minor),
    paidMinor: Number(r.paid_minor),
    retentionHeldMinor: Number(r.retention_held_minor),
  }));
}
