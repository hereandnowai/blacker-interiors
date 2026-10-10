import { z } from "zod";

/**
 * Buying (PRD M11, Phase 5 S4). Pure data and validation shared by the database module, the API and the web app.
 * The lists must match the CHECK constraints of `app.purchase_orders`.
 */
export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "awaiting_approval",
  "ordered",
  "part_received",
  "received",
  "closed",
  "cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

/**
 * Which tax a purchase carries. In India: the vendor is in the buyer's own state (central and state tax), or in
 * another (integrated tax). `none`: the vendor charges no tax. Elsewhere only "some" or "none" matters.
 */
export const PURCHASE_TAX_TREATMENTS = ["same_state", "other_state", "none"] as const;
export type PurchaseTaxTreatment = (typeof PURCHASE_TAX_TREATMENTS)[number];

export const PURCHASE_ORDER_LINES_MAX = 100;

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
/** A quantity of more than nothing with up to three decimals, as text ("12", "2.5"). */
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "More than nothing" });
const prefix = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,6}$/);

/** The workspace's settings for buying, kept under this key in its settings. */
export const PURCHASING_SETTINGS_KEY = "purchasing";

/**
 * How purchase orders, goods received, requests for prices and production orders are numbered, and the amount (in the workspace's own currency, in major
 * units) up to which an order goes out without approval (P5-Q3). Null: by the workspace's country.
 */
export const purchasingSettingsSchema = z
  .object({
    prefixes: z
      .object({
        purchase_order: prefix,
        goods_receipt: prefix,
        rfq: prefix.default("RFQ"),
        production_order: prefix.default("PRD"),
      })
      .strict(),
    approvalLimit: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,3})?$/)
      .nullable(),
  })
  .strict();
export type PurchasingSettings = z.infer<typeof purchasingSettingsSchema>;

export const DEFAULT_PURCHASING_SETTINGS: PurchasingSettings = {
  prefixes: { purchase_order: "PO", goods_receipt: "GRN", rfq: "RFQ", production_order: "PRD" },
  approvalLimit: null,
};

/** The settings as they are kept, with the defaults where nothing (or something that no longer fits) is kept. */
export function purchasingSettingsFrom(value: unknown): PurchasingSettings {
  const whole = purchasingSettingsSchema.safeParse(value);
  if (whole.success) return whole.data;
  const kept = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const merged = purchasingSettingsSchema.safeParse({ ...DEFAULT_PURCHASING_SETTINGS, ...kept });
  return merged.success ? merged.data : DEFAULT_PURCHASING_SETTINGS;
}

/** The limit when the workspace has set none: 50,000 in India, 2,500 elsewhere (P5-Q3). */
export const defaultApprovalLimit = (region: string): string => (region === "IN" ? "50000" : "2500");

/** One line of an order: so many packs of a catalogue item at the price of a pack. */
export const purchaseOrderLineSchema = z
  .object({
    catalogItemId: z.uuid(),
    packs: quantity,
    /** How many of the item's own unit one pack holds; 1 when it is bought by that unit. */
    packSize: quantity.default("1"),
    packLabel: clearable(text(60)),
    /** Of one pack, before tax, in minor units. */
    priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    /** Percent, when the line's rate is not the workspace's default. */
    taxRate: clearable(
      z
        .string()
        .trim()
        .regex(/^\d{1,3}(\.\d{1,2})?$/)
        .refine((v) => Number(v) <= 100, { message: "At most 100" }),
    ),
    vendorCode: clearable(text(60)),
  })
  .strict();
export type PurchaseOrderLineInput = z.infer<typeof purchaseOrderLineSchema>;

/**
 * A purchase order as it is written: who it is ordered from, what for and where it goes, and its lines. The
 * goods go to a place by its id, or to the site of a project (made when it is first used), or nowhere yet.
 */
export const purchaseOrderSchema = z
  .object({
    vendorId: z.uuid(),
    projectId: z.uuid().nullable().optional(),
    deliverToLocationId: z.uuid().nullable().optional(),
    deliverToSiteOfProjectId: z.uuid().nullable().optional(),
    taxTreatment: z.enum(PURCHASE_TAX_TREATMENTS).default("same_state"),
    expectedOn: z.iso.date().nullable().optional(),
    notes: clearable(text(2000)),
    lines: z.array(purchaseOrderLineSchema).min(1).max(PURCHASE_ORDER_LINES_MAX),
  })
  .strict()
  .refine((b) => !(b.deliverToLocationId && b.deliverToSiteOfProjectId), {
    message: "Name one place to deliver to",
    path: ["deliverToLocationId"],
  });
export type PurchaseOrderInput = z.infer<typeof purchaseOrderSchema>;

/** Why an order waiting for approval is sent back, and why an order is cancelled. */
export const returnPurchaseOrderSchema = z.object({ note: text(1000) }).strict();
export const cancelPurchaseOrderSchema = z.object({ reason: text(1000) }).strict();

/** What arrived against an order, or went back to the vendor: so many packs of each of its lines. */
const receiptLines = z
  .array(z.object({ lineId: z.uuid(), packs: quantity }).strict())
  .min(1)
  .max(PURCHASE_ORDER_LINES_MAX)
  .refine((lines) => new Set(lines.map((l) => l.lineId)).size === lines.length, {
    message: "A line is listed once",
  });

/**
 * Goods received against an order. They go to the place the order names unless another is given (a place by its
 * id, or the site of a project). The vendor's own bill number and date can be noted for the accountant.
 */
export const goodsReceiptSchema = z
  .object({
    lines: receiptLines,
    locationId: z.uuid().optional(),
    siteOfProjectId: z.uuid().optional(),
    receivedOn: z.iso.date().optional(),
    vendorBillNumber: clearable(text(60)),
    vendorBillDate: z.iso.date().nullable().optional(),
    note: clearable(text(1000)),
  })
  .strict()
  .refine((b) => !(b.locationId && b.siteOfProjectId), {
    message: "Name one place",
    path: ["locationId"],
  });
export type GoodsReceiptInput = z.infer<typeof goodsReceiptSchema>;

/** Goods sent back to the vendor, from the place they are in, with the reason. */
export const goodsReturnSchema = z
  .object({
    lines: receiptLines,
    locationId: z.uuid(),
    returnedOn: z.iso.date().optional(),
    reason: text(1000),
  })
  .strict();
export type GoodsReturnInput = z.infer<typeof goodsReturnSchema>;

/** Why an order is closed although not everything came. */
export const closePurchaseOrderSchema = z.object({ reason: text(1000) }).strict();

/** A request for prices is open while answers are collected, and closed when it is done with. */
export const RFQ_STATUSES = ["open", "closed"] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];
/** A vendor that was asked has not answered yet, has answered, or has said it cannot supply. */
export const RFQ_VENDOR_STATUSES = ["asked", "answered", "declined"] as const;
export type RfqVendorStatus = (typeof RFQ_VENDOR_STATUSES)[number];
export const RFQ_LINES_MAX = 50;
export const RFQ_VENDORS_MAX = 10;

/** A request for prices: what is needed (in each item's own unit), for which project, by when, from whom. */
export const rfqSchema = z
  .object({
    projectId: z.uuid().nullable().optional(),
    neededBy: z.iso.date().nullable().optional(),
    notes: clearable(text(2000)),
    lines: z
      .array(z.object({ catalogItemId: z.uuid(), quantity }).strict())
      .min(1)
      .max(RFQ_LINES_MAX),
    vendorIds: z
      .array(z.uuid())
      .max(RFQ_VENDORS_MAX)
      .refine((ids) => new Set(ids).size === ids.length, { message: "A vendor is asked once" })
      .default([]),
  })
  .strict();
export type RfqInput = z.infer<typeof rfqSchema>;

/** One more vendor to ask. */
export const rfqVendorSchema = z.object({ vendorId: z.uuid() }).strict();

/**
 * A vendor's answer: for the lines it can supply, the price of a pack (minor units, before tax) and what a pack
 * holds. `declined` says it cannot supply at all; the offers are then left out.
 */
export const rfqAnswerSchema = z
  .object({
    declined: z.boolean().default(false),
    answeredOn: z.iso.date().optional(),
    leadDays: z.number().int().min(0).max(365).nullable().optional(),
    note: clearable(text(1000)),
    offers: z
      .array(
        z
          .object({
            lineId: z.uuid(),
            priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
            packSize: quantity.default("1"),
            packLabel: clearable(text(60)),
          })
          .strict(),
      )
      .max(RFQ_LINES_MAX)
      .refine((offers) => new Set(offers.map((o) => o.lineId)).size === offers.length, {
        message: "A line is priced once",
      })
      .default([]),
  })
  .strict()
  .refine((b) => b.declined !== b.offers.length > 0, {
    message: "An answer prices at least one line, unless the vendor declined",
    path: ["offers"],
  });
export type RfqAnswerInput = z.infer<typeof rfqAnswerSchema>;
