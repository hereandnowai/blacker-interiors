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
    /** The line's key as the API gave it; it lets two versions be compared. Left out for a new line. */
    lineage: nullable(z.uuid()),
  })
  .strict();

export const quoteSectionSchema = z
  .object({
    title: text(200),
    serial: nullable(serial),
    discount: nullable(quoteDiscountSchema),
    /** The section's key as the API gave it; left out for a new section. */
    lineage: nullable(z.uuid()),
    lines: z.array(quoteLineSchema).max(QUOTE_LIMITS.linesPerSection),
  })
  .strict();

const isoDate = z.iso.date();

/** Payment milestones; their percentages add up to 100, or there are none. */
const schedule = z
  .array(z.object({ label: text(200), percent: decimal(4, 3) }).strict())
  .max(QUOTE_LIMITS.milestones)
  .default([]);
/** Terms and conditions, grouped under headings. */
const terms = z
  .array(z.object({ heading: text(120), items: z.array(text(1000)).max(QUOTE_LIMITS.termItems) }).strict())
  .max(QUOTE_LIMITS.terms)
  .default([]);
/** The materials and specifications table. */
const materials = z
  .array(z.object({ label: text(200), value: text(300) }).strict())
  .max(QUOTE_LIMITS.materials)
  .default([]);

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
    schedule,
    terms,
    materials,
    sections: z.array(quoteSectionSchema).max(QUOTE_LIMITS.sections).default([]),
  })
  .strict()
  .refine((q) => !q.issueDate || !q.validUntil || q.validUntil >= q.issueDate, {
    message: "The quote cannot stop being valid before its date",
    path: ["validUntil"],
  });

/**
 * Starting a quote: an empty one, one filled in from a template of the workspace, or the first estimate of a
 * design of the project (its rooms as sections, what goes into them as lines at today's rates).
 */
export const createQuoteSchema = z
  .object({ title: nullable(text(200)), templateId: nullable(z.uuid()), designId: nullable(z.uuid()) })
  .strict()
  .refine((q) => !(q.templateId && q.designId), {
    message: "A quote starts from a template or from a design, not from both",
    path: ["designId"],
  });

/**
 * A quote template (Phase 2 S6b): the parts of a quote a workspace reuses. Rooms with their usual items, without
 * the measurements of any one home; a payment schedule; terms under headings; a materials table. Any part may be
 * empty. A line keeps its rate as a starting point; one picked from the catalogue takes the rate of the day the
 * template is used instead.
 */
export const quoteTemplateContentSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            title: text(200),
            serial: nullable(serial),
            lines: z
              .array(quoteLineSchema.omit({ lineage: true, discount: true }))
              .max(QUOTE_LIMITS.linesPerSection),
          })
          .strict(),
      )
      .max(QUOTE_LIMITS.sections)
      .default([]),
    schedule,
    terms,
    materials,
  })
  .strict();
export type QuoteTemplateContent = z.infer<typeof quoteTemplateContentSchema>;

/** A template is made from a quote that exists: build the quote, then keep its shape under a name. */
export const createQuoteTemplateSchema = z.object({ name: text(120), quoteId: z.uuid() }).strict();
export const renameQuoteTemplateSchema = z.object({ name: text(120) }).strict();

/**
 * The life of a version (Phase 2 S7): what can be done to it, from which states, and where that leaves it. A
 * version is issued straight from draft when its discount is within what its author may give; otherwise it waits
 * for approval first. Sending it back returns it to draft, where it can be changed again.
 */
export const QUOTE_ACTIONS = ["submit", "approve", "return", "issue", "accept", "decline"] as const;
export type QuoteAction = (typeof QUOTE_ACTIONS)[number];

export const QUOTE_TRANSITIONS: Record<QuoteAction, { from: readonly QuoteStatus[]; to: QuoteStatus }> = {
  submit: { from: ["draft"], to: "pending_approval" },
  approve: { from: ["pending_approval"], to: "approved" },
  return: { from: ["pending_approval", "approved"], to: "draft" },
  issue: { from: ["draft", "approved"], to: "issued" },
  accept: { from: ["issued"], to: "accepted" },
  decline: { from: ["issued"], to: "declined" },
};

/** A new version can be started when the newest one is in one of these states. Accepted is a change order (M9). */
export const REVISABLE_QUOTE_STATUSES: readonly QuoteStatus[] = ["issued", "declined", "expired"];

/** Which version a step is taken on (so that a stale page cannot move a newer one), and the note that goes with it. */
export const quoteStepSchema = z
  .object({ version: z.number().int().min(1).max(9999), note: nullable(text(1000)) })
  .strict();

const percentLimit = z
  .string()
  .trim()
  .regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/);

/** P2-Q4: how much discount a person may give alone, in percent of the quote before discounts. */
export const discountLimitsSchema = z.object({ writer: percentLimit, approver: percentLimit }).strict();
export type DiscountLimits = z.infer<typeof discountLimitsSchema>;
export const DEFAULT_DISCOUNT_LIMITS: DiscountLimits = { writer: "5", approver: "15" };

/** P2-Q5: a line under 15% or a quote under 20% is worth a second look, where costs are known. */
export const DEFAULT_MARGIN_LIMITS = { line: "15", quote: "20" };
/** P2-Q7: a quote is valid for 15 days unless it says otherwise. */
export const DEFAULT_VALIDITY_DAYS = 15;
/** P2-Q6: quote numbers read `Q-<year>-<number>` unless the workspace chooses another prefix. */
export const DEFAULT_QUOTE_PREFIX = "Q";

/** What a workspace can set about its quotes. Each has a default until someone changes it. */
export const quoteSettingsSchema = z
  .object({
    numberPrefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{1,8}$/),
    validityDays: z.number().int().min(1).max(365),
    discountLimits: discountLimitsSchema,
    marginLimits: z.object({ line: percentLimit, quote: percentLimit }).strict(),
  })
  .strict()
  // Someone who approves discounts can give at least what the people they approve for can.
  .refine((s) => withinDiscountLimit(s.discountLimits.writer, s.discountLimits.approver), {
    message: "The approvers' limit cannot be below the writers' limit",
    path: ["discountLimits", "approver"],
  });
export type QuoteSettings = z.infer<typeof quoteSettingsSchema>;

/** The limit of a person: none for the owner (null), the approvers' for whoever may approve, else the writers'. */
export function discountLimitFor(
  who: { roleKey?: string | undefined; canApprove: boolean },
  limits: DiscountLimits,
): string | null {
  if (who.roleKey === "owner_admin") return null;
  return who.canApprove ? limits.approver : limits.writer;
}

/** A percentage with up to two decimals as whole hundredths, so that two are compared exactly. */
function hundredths(percent: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(percent.trim());
  if (!match) throw new Error(`Not a percentage: "${percent}"`);
  return BigInt(match[1] ?? "0") * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
}

/** True when a discount of `percent` is within `limit` (null: no limit). */
export const withinDiscountLimit = (percent: string, limit: string | null): boolean =>
  limit === null || hundredths(percent) <= hundredths(limit);

export type QuoteDiscount = z.infer<typeof quoteDiscountSchema>;
export type QuoteLineContent = z.infer<typeof quoteLineSchema>;
export type QuoteSectionContent = z.infer<typeof quoteSectionSchema>;
export type QuoteContent = z.infer<typeof quoteContentSchema>;

/** `Q-2026-0001`: the workspace's prefix, the year, and a number counted per workspace and year (P2-Q6). */
export function formatQuoteNumber(prefix: string, year: number, sequence: number): string {
  return `${prefix}-${String(year)}-${String(sequence).padStart(4, "0")}`;
}
