/**
 * Contracts and billing (PRD M9 and M10, Phase 4). The vocabulary shared by the database, the API and the screens,
 * and how documents are numbered. Nothing here works money out: that is `packages/calc`.
 */
export const CONTRACT_STATUSES = ["draft", "sent", "signed", "cancelled"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/** The documents that are numbered in a series of their own, with the prefix each starts with (P4-Q2). */
export const BILLING_DOCUMENTS = ["tax_invoice", "proforma", "receipt", "credit_note"] as const;
export type BillingDocument = (typeof BILLING_DOCUMENTS)[number];
export const DEFAULT_DOCUMENT_PREFIX: Record<BillingDocument, string> = {
  tax_invoice: "INV",
  proforma: "PI",
  receipt: "RCT",
  credit_note: "CN",
};

export const INVOICE_STATUSES = ["draft", "issued", "part_paid", "paid", "credited", "cancelled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_METHODS = ["upi", "bank_transfer", "cash", "cheque", "card", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** The month a workspace's financial year starts in: April in India, January elsewhere, unless it says otherwise. */
export const financialYearStartFor = (region: string): number =>
  region.trim().toUpperCase() === "IN" ? 4 : 1;

/**
 * The financial year a date falls in, as it is written in a document number: "26-27" for a year that runs across
 * two calendar years (10 October 2026 with a year starting in April), "2026" for a calendar year.
 */
export function financialYearOf(date: string, startMonth: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Not a date: "${date}"`);
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)
    throw new Error("A financial year starts in a month from 1 to 12");
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (startMonth === 1) return String(year);
  const first = month >= startMonth ? year : year - 1;
  const two = (y: number): string => String(y % 100).padStart(2, "0");
  return `${two(first)}-${two(first + 1)}`;
}

/** India's rule for a tax invoice number: at most 16 characters, letters, digits, `-` and `/` only. */
export const DOCUMENT_NUMBER_MAX = 16;

/**
 * A document number: prefix, financial year, and a number counted per series and year (`INV/26-27/0001`). Refuses
 * a number that would break the 16 character rule rather than cutting it.
 */
export function formatDocumentNumber(prefix: string, period: string, sequence: number): string {
  if (!/^[A-Za-z0-9]{1,6}$/.test(prefix)) throw new Error("A prefix is 1 to 6 letters or digits");
  if (!/^[0-9]{2}-[0-9]{2}$|^[0-9]{4}$/.test(period)) throw new Error("Not a financial year");
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error("A document number counts from 1");
  const number = `${prefix}/${period}/${String(sequence).padStart(4, "0")}`;
  if (number.length > DOCUMENT_NUMBER_MAX)
    throw new Error(`"${number}" is longer than ${String(DOCUMENT_NUMBER_MAX)} characters`);
  return number;
}

/** `C-2026-0001`: a contract's number, counted per workspace and calendar year like a quote's (P4-Q1). */
export function formatContractNumber(prefix: string, year: number, sequence: number): string {
  if (!/^[A-Za-z0-9]{1,8}$/.test(prefix)) throw new Error("A prefix is 1 to 8 letters or digits");
  return `${prefix}-${String(year)}-${String(sequence).padStart(4, "0")}`;
}
