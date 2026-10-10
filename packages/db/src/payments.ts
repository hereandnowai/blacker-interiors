import type { InvoiceStatus, PaymentMethod } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Payments (PRD M10, Phase 4 S6): money that arrived for an issued tax invoice. This module stores and reads; how
 * an invoice stands against its payments is worked out by `packages/calc` in the API, which holds the invoice
 * locked while it does. Row-level security scopes every query to the tenant.
 */
export const RECEIPT_COUNTER_KEY = "billing.counter.receipt";

export interface PaymentRow {
  id: string;
  projectId: string;
  invoiceId: string;
  receiptNumber: string;
  amountMinor: number;
  currency: string;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  notes: string | null;
  voidedAt: Date | null;
  voidedBy: string | null;
  voidReason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

interface Raw {
  id: string;
  project_id: string;
  invoice_id: string;
  receipt_number: string;
  amount_minor: bigint;
  currency: string;
  method: string;
  reference: string | null;
  paid_on: string;
  notes: string | null;
  voided_at: Date | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: Date;
  created_by: string | null;
}

const toRow = (r: Raw): PaymentRow => ({
  id: r.id,
  projectId: r.project_id,
  invoiceId: r.invoice_id,
  receiptNumber: r.receipt_number,
  amountMinor: Number(r.amount_minor),
  currency: r.currency.trim(),
  method: r.method as PaymentMethod,
  reference: r.reference,
  paidOn: r.paid_on,
  notes: r.notes,
  voidedAt: r.voided_at,
  voidedBy: r.voided_by,
  voidReason: r.void_reason,
  createdAt: r.created_at,
  createdBy: r.created_by,
});

const COLUMNS = Prisma.sql`id, project_id, invoice_id, receipt_number, amount_minor, currency, method, reference,
  paid_on::text AS paid_on, notes, voided_at, voided_by, void_reason, created_at, created_by`;

/**
 * Payments in the order they were recorded: one by id, those of an invoice, or those that carry a reference
 * (whatever the capitals), which is how a line of a bank statement is matched.
 */
export async function findPayments(
  tx: TenantTx,
  filter: { id?: string; invoiceId?: string; reference?: string },
): Promise<PaymentRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "payment id");
    where.push(Prisma.sql`id = ${filter.id}::uuid`);
  }
  if (filter.invoiceId) {
    assertUuid(filter.invoiceId, "invoice id");
    where.push(Prisma.sql`invoice_id = ${filter.invoiceId}::uuid`);
  }
  if (filter.reference !== undefined)
    where.push(Prisma.sql`lower(reference) = lower(${filter.reference.trim()})`);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS} FROM app.payments WHERE ${Prisma.join(where, " AND ")}
     ORDER BY created_at, id LIMIT 500`;
  return rows.map(toRow);
}

/**
 * Locks an invoice until the transaction ends and says what state it is in, so that two people recording money for
 * it at the same moment are taken one after the other. Null when it is not there.
 */
export async function lockInvoice(
  tx: TenantTx,
  invoiceId: string,
): Promise<{ status: InvoiceStatus } | null> {
  assertUuid(invoiceId, "invoice id");
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM app.invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`;
  return rows[0] ? { status: rows[0].status as InvoiceStatus } : null;
}

/**
 * Records a payment for an invoice the caller holds locked, gives it the next receipt number of the period
 * (through `receiptNumber`, which is handed the count), and sets the invoice to the state the caller worked out.
 */
export async function recordPayment(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    invoiceId: string;
    amountMinor: number;
    currency: string;
    method: PaymentMethod;
    reference: string | null;
    paidOn: string;
    notes: string | null;
    period: string;
    receiptNumber: (sequence: number) => string;
    invoiceStatus: Extract<InvoiceStatus, "part_paid" | "paid">;
  },
): Promise<PaymentRow> {
  assertUuid(o.tenantId);
  assertUuid(o.projectId, "project id");
  assertUuid(o.invoiceId, "invoice id");
  if (o.userId) assertUuid(o.userId, "user id");
  const number = o.receiptNumber(await nextCounter(tx, o.tenantId, RECEIPT_COUNTER_KEY, o.period));
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.payments(tenant_id, project_id, invoice_id, receipt_number, amount_minor, currency, method,
                             reference, paid_on, notes, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.invoiceId}::uuid, ${number}, ${o.amountMinor}::bigint,
            ${o.currency}, ${o.method}, ${o.reference}, ${o.paidOn}::date, ${o.notes}, ${o.userId}::uuid)
    RETURNING ${COLUMNS}`;
  const row = rows[0];
  if (!row) throw new Error("recordPayment: nothing was kept");
  await tx.$executeRaw`UPDATE app.invoices SET status = ${o.invoiceStatus} WHERE id = ${o.invoiceId}::uuid`;
  return toRow(row);
}

/**
 * Voids a payment that was recorded by mistake, with the reason, and sets its invoice (which the caller holds
 * locked) to the state the caller worked out without it. False when the payment is not there or was voided before.
 */
export async function voidPayment(
  tx: TenantTx,
  o: {
    id: string;
    userId: string | null;
    reason: string;
    invoiceStatus: Extract<InvoiceStatus, "issued" | "part_paid">;
  },
): Promise<boolean> {
  assertUuid(o.id, "payment id");
  if (o.userId) assertUuid(o.userId, "user id");
  const voided = await tx.$queryRaw<{ invoice_id: string }[]>`
    UPDATE app.payments SET voided_at = now(), voided_by = ${o.userId}::uuid, void_reason = ${o.reason}
     WHERE id = ${o.id}::uuid AND voided_at IS NULL
    RETURNING invoice_id`;
  const row = voided[0];
  if (!row) return false;
  await tx.$executeRaw`UPDATE app.invoices SET status = ${o.invoiceStatus} WHERE id = ${row.invoice_id}::uuid`;
  return true;
}
