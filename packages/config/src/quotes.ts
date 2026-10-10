import { z } from "zod";
import { MEASURES, QUANTITY_UNITS } from "./catalogue.js";

/**
 * Quotes (PRD M8, Phase 2 S5). The shape of a quote's content as it travels between the screens and the API, and
 * its vocabulary. Numbers are text: a measurement as it was typed, in the quote's unit of length; a rate or an
 * amount in major units of the quote's currency. Nothing here works anything out: that is `packages/calc`.
 * The lists must match the CHECK constraints of the quote tables (a test compares them).
 */
export const QUOTE_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "issued",
  "accepted",
  "declined",
  "expired",
  "superseded",
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** A version can still be changed in these states; after that a change means a new version. */
export const EDITABLE_QUOTE_STATUSES: readonly QuoteStatus[] = ["draft"];

export const QUOTE_LINE_KINDS = ["measured", "count", "running_length", "lump_sum", "formula"] as const;
export type QuoteLineKind = (typeof QUOTE_LINE_KINDS)[number];

export const QUOTE_ROUNDINGS = ["none", "unit"] as const;
export type QuoteRounding = (typeof QUOTE_ROUNDINGS)[number];

export const QUOTE_LIMITS = {
  sections: 60,
  linesPerSection: 200,
  terms: 30,
  termItems: 40,
  materials: 40,
  milestones: 12,
};

/** A plain number, zero or more, with at most `decimals` decimals and no thousands separators. */
const decimal = (decimals: number, digits = 11) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,${String(digits)}}(\\.\\d{1,${String(decimals)}})?$`));
const text = (max: number) => z.string().trim().min(1).max(max);
const nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();
const serial = z.number().int().min(0).max(99999);

export const quoteDiscountSchema = z
  .object({ kind: z.enum(["percent", "amount"]), value: decimal(4) })
  .strict();

export const quoteLineSchema = z
  .object({
    description: text(500),
    kind: z.enum(QUOTE_LINE_KINDS),
    serial: nullable(serial),
    /** Measurements in the quote's unit of length, as typed, with up to three decimals. */
    width: nullable(decimal(3, 7)),
    height: nullable(decimal(3, 7)),
    depth: nullable(decimal(3, 7)),
    measure: nullable(z.enum(MEASURES)),
    /** A count, or a quantity stated in place of the one the measurements give. */
    quantity: nullable(decimal(3)),
    unit: nullable(z.enum(QUANTITY_UNITS)),
    /** The price of one unit, in major units of the quote's currency. */
    rate: nullable(decimal(4)),
    /** A lump sum, in major units. */
    amount: nullable(decimal(4)),
    formula: nullable(text(200)),
    discount: nullable(quoteDiscountSchema),
    taxCode: nullable(text(20)),
    /** The catalogue item the line was picked from. */
    catalogItemId: nullable(z.uuid()),
  })
  .strict();

export const quoteSectionSchema = z
  .object({
    title: text(200),
    serial: nullable(serial),
    discount: nullable(quoteDiscountSchema),
    lines: z.array(quoteLineSchema).max(QUOTE_LIMITS.linesPerSection),
  })
  .strict();

const isoDate = z.iso.date();

/** Everything a person can change on a draft quote. Saving replaces the whole content of the version. */
export const quoteContentSchema = z
  .object({
    title: nullable(text(200)),
    /** The date printed on the quote. Catalogue rates are taken as of this day. */
    issueDate: nullable(isoDate),
    validUntil: nullable(isoDate),
    /** The reference printed on the quote, and the one on the floor plan it was made from. */
    reference: nullable(text(60)),
    planReference: nullable(text(60)),
    notes: nullable(text(5000)),
    rounding: z.enum(QUOTE_ROUNDINGS).default("none"),
    discount: nullable(quoteDiscountSchema),
    /** India: the state the work is supplied in, when it is not the firm's own. Decides CGST and SGST or IGST. */
    placeOfSupply: nullable(text(40)),
    /** Payment milestones; their percentages add up to 100, or there are none. */
    schedule: z
      .array(z.object({ label: text(200), percent: decimal(4, 3) }).strict())
      .max(QUOTE_LIMITS.milestones)
      .default([]),
    /** Terms and conditions, grouped under headings. */
    terms: z
      .array(
        z.object({ heading: text(120), items: z.array(text(1000)).max(QUOTE_LIMITS.termItems) }).strict(),
      )
      .max(QUOTE_LIMITS.terms)
      .default([]),
    /** The materials and specifications table. */
    materials: z
      .array(z.object({ label: text(200), value: text(300) }).strict())
      .max(QUOTE_LIMITS.materials)
      .default([]),
    sections: z.array(quoteSectionSchema).max(QUOTE_LIMITS.sections).default([]),
  })
  .strict()
  .refine((q) => !q.issueDate || !q.validUntil || q.validUntil >= q.issueDate, {
    message: "The quote cannot stop being valid before its date",
    path: ["validUntil"],
  });

export const createQuoteSchema = z.object({ title: nullable(text(200)) }).strict();

export type QuoteDiscount = z.infer<typeof quoteDiscountSchema>;
export type QuoteLineContent = z.infer<typeof quoteLineSchema>;
export type QuoteSectionContent = z.infer<typeof quoteSectionSchema>;
export type QuoteContent = z.infer<typeof quoteContentSchema>;

/** `Q-2026-0001`: the workspace's prefix, the year, and a number counted per workspace and year (P2-Q6). */
export function formatQuoteNumber(prefix: string, year: number, sequence: number): string {
  return `${prefix}-${String(year)}-${String(sequence).padStart(4, "0")}`;
}
