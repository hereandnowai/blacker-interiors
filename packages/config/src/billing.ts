import { z } from "zod";

/**
 * Contracts and billing (PRD M9 and M10, Phase 4). The vocabulary shared by the database, the API and the screens,
 * and how documents are numbered. Nothing here works money out: that is `packages/calc`.
 */
export const CONTRACT_STATUSES = ["draft", "sent", "signed", "cancelled"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/** The steps of a contract's life. A signed contract stays: its value changes through a change order (P4-Q13). */
export const CONTRACT_ACTIONS = ["send", "sign", "cancel"] as const;
export type ContractAction = (typeof CONTRACT_ACTIONS)[number];
export const CONTRACT_TRANSITIONS: Record<
  ContractAction,
  { from: readonly ContractStatus[]; to: ContractStatus }
> = {
  send: { from: ["draft"], to: "sent" },
  // Signed on paper at the meeting: a contract need not have been sent first.
  sign: { from: ["draft", "sent"], to: "signed" },
  cancel: { from: ["draft", "sent"], to: "cancelled" },
};
export const DEFAULT_CONTRACT_PREFIX = "C";

const minorUnits = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const percentText = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/);

/**
 * A contract's value as it is kept: what tax is taken on at each rate, each tax on it, the quote's rounding, and
 * the total they add up to, all in minor units. `rate` is null when there is no tax at all.
 */
export const contractValueSchema = z
  .object({
    groups: z
      .array(
        z
          .object({
            rate: percentText.nullable(),
            taxableMinor: minorUnits,
            components: z
              .array(
                z
                  .object({
                    name: z.enum(["CGST", "SGST", "IGST", "VAT", "SALES_TAX"]),
                    rate: percentText,
                    amountMinor: minorUnits,
                  })
                  .strict(),
              )
              .max(4),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    taxableMinor: minorUnits,
    taxMinor: minorUnits,
    roundingMinor: minorUnits,
    totalMinor: minorUnits,
  })
  .strict();
export type ContractValue = z.infer<typeof contractValueSchema>;

/** The payment schedule a contract was agreed with: what falls due at each milestone. */
export const contractScheduleSchema = z
  .array(
    z.object({ label: z.string().min(1).max(200), percent: percentText, amountMinor: minorUnits }).strict(),
  )
  .max(12);
export type ContractSchedule = z.infer<typeof contractScheduleSchema>;

const retentionPercent = z
  .string()
  .trim()
  .regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/);

/** What can still be changed on a contract that has not gone out: its title and the retention (P4-Q4). */
export const updateContractSchema = z
  .object({
    title: z.string().trim().max(200).nullable().optional(),
    retentionPercent: retentionPercent.optional(),
  })
  .strict();

/** Which wording a new contract starts with: a template of the workspace, or its default when none is named. */
export const createContractSchema = z.object({ templateId: z.uuid().nullable().optional() }).strict();

/** Who signed for the client and on which day, as staff record it. */
export const signContractSchema = z
  .object({ signedByName: z.string().trim().min(1).max(200), signedOn: z.iso.date().optional() })
  .strict();

export const cancelContractSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

/**
 * A change order (Phase 4 S8): after signing, a contract's value changes only through one. It is a draft while it
 * is written, and `signed` once the client has agreed to it, which is when the contract's value changes.
 */
export const CHANGE_ORDER_STATUSES = ["draft", "signed"] as const;
export type ChangeOrderStatus = (typeof CHANGE_ORDER_STATUSES)[number];
/** What a line of a change order does: work that is added, or work that is taken off. */
export const CHANGE_EFFECTS = ["add", "remove"] as const;
export type ChangeEffect = (typeof CHANGE_EFFECTS)[number];
export const CHANGE_ORDER_LINES_MAX = 30;

/**
 * A line as it is typed: what the work is, its amount in major units (more than nothing; before tax or with the
 * tax inside it, as the contract's quote has its prices), and whether it is added or taken off.
 */
export const changeOrderLineSchema = z
  .object({
    description: z.string().trim().min(1).max(300),
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,13}(\.\d{1,3})?$/),
    effect: z.enum(CHANGE_EFFECTS),
  })
  .strict();
export type ChangeOrderLine = z.infer<typeof changeOrderLineSchema>;
export const changeOrderLinesSchema = z.array(changeOrderLineSchema).min(1).max(CHANGE_ORDER_LINES_MAX);

/** A change order as it is written: what it is about, and its lines. */
export const changeOrderSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    lines: changeOrderLinesSchema,
  })
  .strict();

/**
 * A change order as it is first written. It may name the change request it comes from (Phase 5 S8): that request
 * is then marked as taken up.
 */
export const createChangeOrderSchema = changeOrderSchema.extend({ changeRequestId: z.uuid().optional() });

/** Who agreed to the change order for the client and on which day, as staff record it. */
export const signChangeOrderSchema = signContractSchema;

/** A change order's number as it is shown: counted per contract. */
export const formatChangeOrderNumber = (seq: number): string => `CO-${String(seq)}`;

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

/** The kinds of invoice that are raised against a milestone: one that asks for money, and the tax document. */
export const INVOICE_KINDS = ["tax_invoice", "proforma"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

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

/** Where the workspace's billing settings are kept among its settings. */
export const BILLING_SETTINGS_KEY = "billing";

const optional = <T extends z.ZodType>(schema: T) => schema.nullable();
const plain = (max: number) => z.string().trim().min(1).max(max);
const prefix = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,6}$/);

/**
 * What a workspace's invoices need to know about the firm (P4-Q2, P4-Q5, P4-Q7): its tax registration number, how
 * it is paid, how its documents are numbered and when an invoice falls due. Everything may be empty: a document
 * then leaves the matter out, and the screens say what is missing.
 */
export const billingSettingsSchema = z
  .object({
    /** GSTIN in India, TRN in the UAE, a VAT number elsewhere: letters and digits as they are written. */
    taxNumber: optional(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{5,20}$/),
    ),
    /** The HSN or SAC code an invoice line carries (India); none elsewhere. */
    serviceCode: optional(
      z
        .string()
        .trim()
        .regex(/^[0-9]{4,8}$/),
    ),
    /** A UPI ID to pay to, with the name the payer's app shows. India only. */
    upi: optional(
      z
        .object({
          address: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/),
          payeeName: plain(100),
        })
        .strict(),
    ),
    /** The bank account to transfer to. The code is the IFSC in India, a SWIFT or BIC code elsewhere. */
    bank: optional(
      z
        .object({
          accountName: plain(100),
          accountNumber: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9 ]{4,40}$/),
          bankName: plain(100),
          branch: optional(plain(100)),
          code: optional(
            z
              .string()
              .trim()
              .toUpperCase()
              .regex(/^[A-Z0-9]{4,20}$/),
          ),
        })
        .strict(),
    ),
    /** The letters each series of documents starts with, and a contract's number. */
    prefixes: z
      .object({ tax_invoice: prefix, proforma: prefix, receipt: prefix, credit_note: prefix })
      .strict(),
    contractPrefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{1,8}$/),
    /** How many days after it is issued an invoice falls due. */
    dueDays: z.number().int().min(0).max(365),
    /** The month the financial year starts in; null: by the workspace's country (April in India, January elsewhere). */
    financialYearStartMonth: optional(z.number().int().min(1).max(12)),
    /** The names the accounting program has for the ledgers an export posts to (P4-Q11). */
    ledgers: z
      .object({
        sales: plain(100),
        cgst: plain(100),
        sgst: plain(100),
        igst: plain(100),
        vat: plain(100),
        rounding: plain(100),
      })
      .strict(),
  })
  .strict();
export type BillingSettings = z.infer<typeof billingSettingsSchema>;

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  taxNumber: null,
  serviceCode: null,
  upi: null,
  bank: null,
  prefixes: { ...DEFAULT_DOCUMENT_PREFIX },
  contractPrefix: DEFAULT_CONTRACT_PREFIX,
  dueDays: 7,
  financialYearStartMonth: null,
  ledgers: { sales: "Sales", cgst: "CGST", sgst: "SGST", igst: "IGST", vat: "VAT", rounding: "Round Off" },
};

/** The settings as they are kept, with the defaults where nothing (or something that no longer fits) is kept. */
export function billingSettingsFrom(value: unknown): BillingSettings {
  const whole = billingSettingsSchema.safeParse(value);
  if (whole.success) return whole.data;
  // Kept before a field was added: what is there and fits is taken, the rest is the default.
  const kept = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const merged = billingSettingsSchema.safeParse({ ...DEFAULT_BILLING_SETTINGS, ...kept });
  return merged.success ? merged.data : DEFAULT_BILLING_SETTINGS;
}

/** Which milestone of a contract an invoice is raised for (counted from zero), and which kind of invoice. */
export const createInvoiceSchema = z
  // Beyond the schedule's lines there may be lines for what change orders left over.
  .object({ milestone: z.number().int().min(0).max(99), kind: z.enum(INVOICE_KINDS) })
  .strict();

/**
 * What is decided when an invoice is issued: its date (today unless given, never a day to come), when it falls due
 * (by the workspace's setting unless given), the client's tax number if they have one, and a note for the document.
 */
export const issueInvoiceSchema = z
  .object({
    issueDate: z.iso.date().optional(),
    dueDate: z.iso.date().optional(),
    buyerTaxNumber: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{5,20}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const cancelInvoiceSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

/**
 * What an issued invoice says besides its amounts, kept as it stood on the day: who issues it, who it is for, where
 * the supply is made, and how to pay. Anything the workspace had not filled in is null and left off the document.
 */
export const invoiceDetailsSchema = z
  .object({
    seller: z
      .object({ name: z.string(), address: z.string().nullable(), taxNumber: z.string().nullable() })
      .strict(),
    buyer: z
      .object({ name: z.string(), lines: z.array(z.string()).max(6), taxNumber: z.string().nullable() })
      .strict(),
    placeOfSupply: z.string().nullable(),
    serviceCode: z.string().nullable(),
    contractNumber: z.string(),
    quoteNumber: z.string(),
    upi: billingSettingsSchema.shape.upi,
    bank: billingSettingsSchema.shape.bank,
  })
  .strict();
export type InvoiceDetails = z.infer<typeof invoiceDetailsSchema>;

/**
 * Money that arrived for an invoice, as staff record it: the amount in major units as it is typed, how it came, the
 * day, and the reference the bank or the payer's app gave it. `sameReference` says that the person has seen that
 * another payment carries the same reference and means it.
 */
export const recordPaymentSchema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,13}(\.\d{1,3})?$/),
    method: z.enum(PAYMENT_METHODS),
    paidOn: z.iso.date(),
    reference: z.string().trim().min(1).max(100).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    sameReference: z.boolean().optional(),
  })
  .strict();

export const voidPaymentSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

/**
 * A credit note for an invoice: how much it takes back, in major units as typed (everything still open when left
 * out), and why.
 */
export const createCreditNoteSchema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,13}(\.\d{1,3})?$/)
      .optional(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

/** How long an open invoice has been due: not yet, or for so many days (P4-Q12 and the accounts list). */
export const AGEING_BUCKETS = ["not_due", "d1_30", "d31_60", "d61_90", "over_90"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** The days from one calendar day to another (`2026-10-10`); negative when `to` is the earlier one. */
export function daysBetween(from: string, to: string): number {
  const day = (date: string): number => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Not a date: "${date}"`);
    return Date.parse(`${date}T00:00:00.000Z`);
  };
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/** The days an invoice is overdue today (nothing while it is not due, or has no due date), and the band that is. */
export function ageing(dueDate: string | null, today: string): { daysOverdue: number; bucket: AgeingBucket } {
  const days = dueDate === null ? 0 : Math.max(0, daysBetween(dueDate, today));
  const bucket: AgeingBucket =
    days === 0 ? "not_due" : days <= 30 ? "d1_30" : days <= 60 ? "d31_60" : days <= 90 ? "d61_90" : "over_90";
  return { daysOverdue: days, bucket };
}

const isDay = (text: string): boolean => z.iso.date().safeParse(text).success;

/** The days an export covers: both ends count, the first is not after the last, and it is a year at most. */
export const exportRangeSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .strict()
  .refine((range) => range.from <= range.to, { message: "The first day is after the last" })
  // What is not a date at all has been said already; it is not counted.
  .refine((range) => !isDay(range.from) || !isDay(range.to) || daysBetween(range.from, range.to) <= 366, {
    message: "An export covers a year at most",
  });
