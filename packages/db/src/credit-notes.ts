import { contractValueSchema, type ContractValue, type InvoiceStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Credit notes (PRD M10, Phase 4 S6): what takes an issued tax invoice back, whole or in part. This module stores
 * and reads; the amounts are worked out by `packages/calc` in the API, which holds the invoice locked while it
 * does. Row-level security scopes every query to the tenant.
 */
export const CREDIT_NOTE_COUNTER_KEY = "billing.counter.credit_note";

export interface CreditNoteRow {
  id: string;
  projectId: string;
  invoiceId: string;
  number: string;
  currency: string;
  /** The engine's amounts, negative: added to the invoice's they give what the invoice is still for. */
  amounts: ContractValue;
  totalMinor: number;
  reason: string;
  issueDate: string;
  createdAt: Date;
  createdBy: string | null;
}

interface Raw {
  id: string;
  project_id: string;
  invoice_id: string;
  number: string;
  currency: string;
  amounts: unknown;
  total_minor: bigint;
  reason: string;
  issue_date: string;
  created_at: Date;
  created_by: string | null;
}

const toRow = (r: Raw): CreditNoteRow => ({
  id: r.id,
  projectId: r.project_id,
  invoiceId: r.invoice_id,
  number: r.number,
  currency: r.currency.trim(),
  amounts: contractValueSchema.parse(r.amounts),
  totalMinor: Number(r.total_minor),
  reason: r.reason,
  issueDate: r.issue_date,
  createdAt: r.created_at,
  createdBy: r.created_by,
});

const COLUMNS = Prisma.sql`id, project_id, invoice_id, number, currency, amounts, total_minor, reason,
  issue_date::text AS issue_date, created_at, created_by`;

/** The credit notes of an invoice, in the order they were issued. */
export async function findCreditNotes(tx: TenantTx, invoiceId: string): Promise<CreditNoteRow[]> {
  assertUuid(invoiceId, "invoice id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS} FROM app.credit_notes WHERE invoice_id = ${invoiceId}::uuid ORDER BY created_at, id LIMIT 200`;
  return rows.map(toRow);
}

/** One credit note by its id; null when it is not there. */
export async function getCreditNote(tx: TenantTx, id: string): Promise<CreditNoteRow | null> {
  assertUuid(id, "credit note id");
  const rows = await tx.$queryRaw<Raw[]>`SELECT ${COLUMNS} FROM app.credit_notes WHERE id = ${id}::uuid`;
  return rows[0] ? toRow(rows[0]) : null;
}

/**
 * Issues a credit note for an invoice the caller holds locked: it gets the next number of its series in the period
 * (through `number`, which is handed the count), and the invoice is set to the state the caller worked out.
 */
export async function createCreditNote(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    invoiceId: string;
    currency: string;
    amounts: ContractValue;
    reason: string;
    issueDate: string;
    period: string;
    number: (sequence: number) => string;
    invoiceStatus: Extract<InvoiceStatus, "issued" | "part_paid" | "paid" | "credited">;
  },
): Promise<CreditNoteRow> {
  assertUuid(o.tenantId);
  assertUuid(o.projectId, "project id");
  assertUuid(o.invoiceId, "invoice id");
  if (o.userId) assertUuid(o.userId, "user id");
  const amounts = contractValueSchema.parse(o.amounts);
  const number = o.number(await nextCounter(tx, o.tenantId, CREDIT_NOTE_COUNTER_KEY, o.period));
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.credit_notes(tenant_id, project_id, invoice_id, number, currency, amounts, total_minor, reason,
                                 issue_date, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.invoiceId}::uuid, ${number}, ${o.currency},
            ${JSON.stringify(amounts)}::jsonb, ${amounts.totalMinor}::bigint, ${o.reason}, ${o.issueDate}::date,
            ${o.userId}::uuid)
    RETURNING ${COLUMNS}`;
  const row = rows[0];
  if (!row) throw new Error("createCreditNote: nothing was kept");
  await tx.$executeRaw`UPDATE app.invoices SET status = ${o.invoiceStatus} WHERE id = ${o.invoiceId}::uuid`;
  return toRow(row);
}
