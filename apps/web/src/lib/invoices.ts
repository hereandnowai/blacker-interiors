/**
 * Invoices as the API returns them (`GET /invoices/:id`). Every figure was worked out by the engine on the server;
 * amounts ending in `Minor` are whole minor units of the invoice's currency.
 */
export const INVOICE_KINDS = ["tax_invoice", "proforma"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export type InvoiceStatus = "draft" | "issued" | "part_paid" | "paid" | "credited" | "cancelled";

/** An invoice in a list (`GET /contracts/:id/invoices`, `GET /projects/:id/invoices`). */
export interface InvoiceSummary {
  id: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  /** Given when the invoice is issued; null while it is a draft. */
  number: string | null;
  projectId: string;
  contractId: string;
  contractNumber: string;
  /** Which line of the contract's payment schedule it is for, counted from zero, and that line's name. */
  milestone: number;
  label: string;
  currency: string;
  totalMinor: number;
  /** Held back until handover while the contract's retention is held, and what of the invoice is to be paid now. */
  retentionHeldMinor: number;
  payableNowMinor: number;
  issueDate: string | null;
  dueDate: string | null;
}

/**
 * A line a contract is invoiced by (`GET /contracts/:id/invoices`): a line of its payment schedule, or a line
 * beyond it for what change orders left over. `amountMinor` is what the line is for now.
 */
export interface ContractMilestone {
  index: number;
  label: string;
  /** Null for a line beyond the schedule. */
  percent: string | null;
  amountMinor: number;
  /** True while the line has no tax invoice. */
  open: boolean;
}

/**
 * Where the money of a contract, or of a project's signed contracts in one currency, stands
 * (`GET /contracts/:id/money`, `GET /projects/:id/money`).
 */
export interface MoneyGlance {
  currency: string;
  contracts: number;
  valueMinor: number;
  /** Issued tax invoices with their credit notes taken off, and what of the value is still to be invoiced. */
  invoicedMinor: number;
  toInvoiceMinor: number;
  receivedMinor: number;
  /** Invoiced and not yet received; of it, what is held back until handover and what is due now. */
  outstandingMinor: number;
  heldMinor: number;
  dueNowMinor: number;
}

export interface Invoice extends InvoiceSummary {
  timezone: string;
  amounts: {
    groups: {
      rate: string | null;
      taxableMinor: number;
      components: { name: string; rate: string; amountMinor: number }[];
    }[];
    taxableMinor: number;
    taxMinor: number;
    roundingMinor: number;
    totalMinor: number;
  };
  amountInWords: string;
  /** What the document says about the firm, the client and how to pay; null while it is a draft. */
  details: {
    seller: { name: string; address: string | null; taxNumber: string | null };
    buyer: { name: string; lines: string[]; taxNumber: string | null };
    placeOfSupply: string | null;
    serviceCode: string | null;
    contractNumber: string;
    quoteNumber: string;
    upi: { address: string; payeeName: string } | null;
    bank: {
      accountName: string;
      accountNumber: string;
      bankName: string;
      branch: string | null;
      code: string | null;
    } | null;
  } | null;
  notes: string | null;
  upiUri: string | null;
  actions: ("issue" | "cancel" | "delete")[];
  history: {
    createdAt: string;
    createdBy: string | null;
    issuedAt: string | null;
    issuedBy: string | null;
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancelReason: string | null;
  };
}

/** The colour a status is shown in. */
export const INVOICE_STATUS_TONE: Record<InvoiceStatus, "neutral" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  issued: "warn",
  part_paid: "warn",
  paid: "good",
  credited: "neutral",
  cancelled: "bad",
};

export const PAYMENT_METHODS = ["upi", "bank_transfer", "cash", "cheque", "card", "other"] as const;

/** The payments of an invoice (`GET /invoices/:id/payments`), with how the invoice stands against them. */
export interface InvoicePayments {
  invoiceId: string;
  status: InvoiceStatus;
  currency: string;
  totalMinor: number;
  /** What credit notes took back, what has arrived, and what is still to come. */
  creditedMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  /** What is held back until handover, and what of the outstanding amount is due now. */
  retentionHeldMinor: number;
  dueNowMinor: number;
  /** True when the person may record money for this invoice now, and when they may issue a credit note for it. */
  canRecord: boolean;
  canCredit: boolean;
  /** The credit notes issued for the invoice; their totals are negative. */
  credits: {
    id: string;
    number: string;
    totalMinor: number;
    reason: string;
    issueDate: string;
    issuedBy: string | null;
  }[];
  items: {
    id: string;
    receiptNumber: string;
    amountMinor: number;
    currency: string;
    method: (typeof PAYMENT_METHODS)[number];
    reference: string | null;
    paidOn: string;
    notes: string | null;
    recordedAt: string;
    recordedBy: string | null;
    voided: { at: string; by: string | null; reason: string } | null;
    proofs: { id: string; fileName: string; contentType: string; bytes: number; uploadedAt: string }[];
  }[];
}
