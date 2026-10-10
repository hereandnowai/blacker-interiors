import { z } from "zod";
import { DESIGN_ITEM_KINDS } from "./designs.js";

/**
 * Catalogue and rate card (PRD M7, Phase 2 S4). Pure data and validation shared by the database module, the API and
 * the web app. The lists must match the CHECK constraints of `app.catalog_items` (a test compares them).
 */
export const CATALOG_CATEGORIES = [
  "module",
  "material",
  "finish",
  "hardware",
  "accessory",
  "service",
  "appliance",
] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

/** How an item is priced, which is how a quote line for it is worked out. */
export const PRICING_KINDS = ["area", "running_length", "unit", "lump_sum", "formula"] as const;
export type PricingKind = (typeof PRICING_KINDS)[number];

/** Which measurements of an area item multiply into its quantity. */
export const MEASURES = ["W*H", "W*D", "H*D", "W*H*D"] as const;
export type MeasureKey = (typeof MEASURES)[number];

/**
 * Units a quantity is counted in. The screens translate these keys. The last seven are how materials are bought
 * and kept in stock (Phase 5): a sheet, a kilogram, a litre, a box, a roll, a pair, a bag.
 */
export const QUANTITY_UNITS = [
  "sqft",
  "sqm",
  "rft",
  "m",
  "cft",
  "cum",
  "no",
  "set",
  "ls",
  "sheet",
  "kg",
  "l",
  "box",
  "roll",
  "pair",
  "bag",
] as const;
export type QuantityUnit = (typeof QUANTITY_UNITS)[number];

/** The units that make sense for a pricing kind in a workspace that measures in feet or in metres. */
export function unitsFor(pricing: PricingKind): readonly QuantityUnit[] {
  switch (pricing) {
    case "area":
      return ["sqft", "sqm", "cft", "cum"];
    case "running_length":
      return ["rft", "m"];
    case "unit":
      return ["no", "set", "sheet", "kg", "l", "box", "roll", "pair", "bag"];
    case "lump_sum":
      return ["ls"];
    case "formula":
      return QUANTITY_UNITS;
  }
}

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();

/** Words the quote warnings look for; stored in lower case. */
const tags = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,29}$/u),
  )
  .max(20);

/** A usual size in millimetres, as a plain decimal above nothing: 600, 2100, 18.5. */
const millimetres = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "A size is above nothing" });

const itemFields = {
  code: clearable(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/),
  ),
  name: text(200),
  category: z.enum(CATALOG_CATEGORIES),
  description: clearable(text(2000)),
  pricing: z.enum(PRICING_KINDS),
  unit: z.enum(QUANTITY_UNITS),
  measure: clearable(z.enum(MEASURES)),
  formula: clearable(text(200)),
  taxCode: clearable(text(20)),
  /** How the item is built in the 3D view, and its usual width, depth and height in millimetres (P3-Q4). */
  shapeKind: clearable(z.enum(DESIGN_ITEM_KINDS)),
  usualWidthMm: clearable(millimetres),
  usualDepthMm: clearable(millimetres),
  usualHeightMm: clearable(millimetres),
  tags: tags.default([]),
  active: z.boolean().default(true),
};

/** The rules that tie an item's fields together, for a new item or for the result of a change. */
export function catalogItemProblem(item: {
  pricing: PricingKind;
  unit: QuantityUnit;
  measure?: MeasureKey | null | undefined;
  formula?: string | null | undefined;
}): { field: "unit" | "measure" | "formula"; message: string } | null {
  if (!unitsFor(item.pricing).includes(item.unit))
    return { field: "unit", message: "This unit does not fit the way the item is priced" };
  if (item.pricing === "formula" && !item.formula)
    return { field: "formula", message: "An item priced by formula needs the formula" };
  if (item.pricing !== "formula" && item.formula)
    return { field: "formula", message: "Only an item priced by formula has a formula" };
  if (item.pricing !== "area" && item.measure)
    return { field: "measure", message: "Only an item priced by area says which measurements multiply" };
  return null;
}

export const createCatalogItemSchema = z
  .object(itemFields)
  .strict()
  .superRefine((item, ctx) => {
    const problem = catalogItemProblem(item);
    if (problem) ctx.addIssue({ code: "custom", path: [problem.field], message: problem.message });
  });

export const updateCatalogItemSchema = z
  .object({
    ...itemFields,
    name: itemFields.name.optional(),
    category: itemFields.category.optional(),
    pricing: itemFields.pricing.optional(),
    unit: itemFields.unit.optional(),
    // No default here: leaving the tags out of a change must leave them as they are.
    tags: tags.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

const isoDate = z.iso.date();

const priceListFields = {
  name: text(120),
  currency: z.string().regex(/^[A-Z]{3}$/),
  region: clearable(text(60)),
  validFrom: isoDate,
  /** Left out or null: until a newer list takes over. */
  validTo: isoDate.nullable().optional(),
  active: z.boolean().default(true),
};
const periodOk = (b: { validFrom?: string | undefined; validTo?: string | null | undefined }): boolean =>
  !b.validFrom || !b.validTo || b.validTo >= b.validFrom;

export const createPriceListSchema = z
  .object(priceListFields)
  .strict()
  .refine(periodOk, { message: "The last day cannot be before the first", path: ["validTo"] });

export const updatePriceListSchema = z
  .object({
    name: priceListFields.name.optional(),
    region: priceListFields.region,
    validFrom: isoDate.optional(),
    validTo: isoDate.nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" })
  .refine(periodOk, { message: "The last day cannot be before the first", path: ["validTo"] });

const minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** An item's price in a list: what the client pays per unit and, when known, what it costs the firm. */
export const priceSchema = z.object({ sellMinor: minor, costMinor: minor.nullable().optional() }).strict();

export type CreateCatalogItem = z.infer<typeof createCatalogItemSchema>;
export type UpdateCatalogItem = z.infer<typeof updateCatalogItemSchema>;
export type CreatePriceList = z.infer<typeof createPriceListSchema>;
export type UpdatePriceList = z.infer<typeof updatePriceListSchema>;
export type PriceInput = z.infer<typeof priceSchema>;
