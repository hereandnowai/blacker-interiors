import {
  contractValueSchema,
  type ContractValue,
  type InvoiceDetails,
  type PaymentMethod,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * What the accountant's exports are made of (PRD M10: accounting export; Phase 4 S7): the tax invoices and credit
 * notes dated within a range of days, and the payments that arrived within it. Read only. `memberUserId` applies
 * the record-level rule for people who only see the projects they are on. At most `EXPORT_LIMIT` of each.
 */
export const EXPORT_LIMIT = 5_000;

export interface ExportDocument {
  type: "tax_invoice" | "credit_note";
  number: string;
  date: string;
  dueDate: string | null;
  /** For a credit note: the invoice it takes back. */
  againstNumber: string | null;
  projectName: string;
  contractNumber: string;
  label: string;
  currency: string;
  /** The engine's amounts; a credit note's are negative. */
  amounts: ContractValue;
  /** What the invoice said about the firm and the client when it was issued. */
  details: Partial<InvoiceDetails>;
  status: string;
  reason: string | null;
}

export interface ExportPayment {
  receiptNumber: string;
  paidOn: string;
  invoiceNumber: string;
  clientName: string;
  projectName: string;
  method: PaymentMethod;
  reference: string | null;
  amountMinor: number;
  currency: string;
  voidReason: string | null;
}

const range = (o: { from: string; to: string }): void => {
  for (const day of [o.from, o.to])
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("billing export: not a date");
};
const visible = (memberUserId: string | undefined, project: Prisma.Sql): Prisma.Sql => {
  if (!memberUserId) return Prisma.sql`true`;
  assertUuid(memberUserId, "user id");
  return Prisma.sql`EXISTS (SELECT 1 FROM app.project_members pm
                             WHERE pm.tenant_id = app.current_tenant() AND pm.project_id = ${project}
                               AND pm.user_id = ${memberUserId}::uuid)`;
};

/** Tax invoices and credit notes dated within the range, in the order of their dates and numbers. */
export async function exportDocuments(
  tx: TenantTx,
  o: { from: string; to: string; memberUserId?: string },
): Promise<ExportDocument[]> {
  range(o);
  const rows = await tx.$queryRaw<
    {
      type: string;
      number: string;
      date: string;
      due_date: string | null;
      against_number: string | null;
      project_name: string;
      contract_number: string;
      label: string;
      currency: string;
      amounts: unknown;
      details: Partial<InvoiceDetails>;
      status: string;
      reason: string | null;
    }[]
  >`
    SELECT * FROM (
      SELECT 'tax_invoice' AS type, i.number, i.issue_date::text AS date, i.due_date::text AS due_date,
             NULL::text AS against_number, p.name AS project_name, c.number AS contract_number, i.label,
             i.currency, i.amounts, i.details, i.status, NULL::text AS reason
        FROM app.invoices i
        JOIN app.contracts c ON c.tenant_id = i.tenant_id AND c.id = i.contract_id
        JOIN app.projects p ON p.tenant_id = i.tenant_id AND p.id = i.project_id
       WHERE i.kind = 'tax_invoice' AND i.number IS NOT NULL
         AND i.issue_date BETWEEN ${o.from}::date AND ${o.to}::date
         AND ${visible(o.memberUserId, Prisma.sql`i.project_id`)}
      UNION ALL
      SELECT 'credit_note', n.number, n.issue_date::text, NULL, i.number, p.name, c.number, i.label,
             n.currency, n.amounts, i.details, 'issued', n.reason
        FROM app.credit_notes n
        JOIN app.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        JOIN app.contracts c ON c.tenant_id = i.tenant_id AND c.id = i.contract_id
        JOIN app.projects p ON p.tenant_id = n.tenant_id AND p.id = n.project_id
       WHERE n.issue_date BETWEEN ${o.from}::date AND ${o.to}::date
         AND ${visible(o.memberUserId, Prisma.sql`n.project_id`)}
    ) d
    ORDER BY d.date, d.type DESC, d.number
    LIMIT ${EXPORT_LIMIT}`;
  return rows.map((r) => ({
    type: r.type as ExportDocument["type"],
    number: r.number,
    date: r.date,
    dueDate: r.due_date,
    againstNumber: r.against_number,
    projectName: r.project_name,
    contractNumber: r.contract_number,
    label: r.label,
    currency: r.currency.trim(),
    amounts: contractValueSchema.parse(r.amounts),
    details: r.details,
    status: r.status,
    reason: r.reason,
  }));
}

/** Payments that arrived within the range, voided ones too (marked as such), in the order of their receipts. */
export async function exportPayments(
  tx: TenantTx,
  o: { from: string; to: string; memberUserId?: string },
): Promise<ExportPayment[]> {
  range(o);
  const rows = await tx.$queryRaw<
    {
      receipt_number: string;
      paid_on: string;
      invoice_number: string | null;
      client_name: string;
      project_name: string;
      method: string;
      reference: string | null;
      amount_minor: bigint;
      currency: string;
      void_reason: string | null;
    }[]
  >`
    SELECT pay.receipt_number, pay.paid_on::text AS paid_on, i.number AS invoice_number, cl.name AS client_name,
           p.name AS project_name, pay.method, pay.reference, pay.amount_minor, pay.currency, pay.void_reason
      FROM app.payments pay
      JOIN app.invoices i ON i.tenant_id = pay.tenant_id AND i.id = pay.invoice_id
      JOIN app.projects p ON p.tenant_id = pay.tenant_id AND p.id = pay.project_id
      JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
     WHERE pay.paid_on BETWEEN ${o.from}::date AND ${o.to}::date
       AND ${visible(o.memberUserId, Prisma.sql`pay.project_id`)}
     ORDER BY pay.paid_on, pay.receipt_number
     LIMIT ${EXPORT_LIMIT}`;
  return rows.map((r) => ({
    receiptNumber: r.receipt_number,
    paidOn: r.paid_on,
    invoiceNumber: r.invoice_number ?? "",
    clientName: r.client_name,
    projectName: r.project_name,
    method: r.method as PaymentMethod,
    reference: r.reference,
    amountMinor: Number(r.amount_minor),
    currency: r.currency.trim(),
    voidReason: r.void_reason,
  }));
}
