import { z } from "zod";

/**
 * Vendors and what they charge (PRD M11, Phase 5 S1). Pure data and validation shared by the database module, the
 * API and the web app.
 */
const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();

const vendorFields = {
  code: clearable(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/),
  ),
  name: text(200),
  contactName: clearable(text(200)),
  phone: clearable(
    z
      .string()
      .trim()
      .regex(/^[0-9+()\- ]{5,40}$/),
  ),
  email: clearable(z.email().max(320)),
  address: clearable(text(500)),
  city: clearable(text(120)),
  /** The state or emirate. In India it decides which GST a purchase carries. */
  region: clearable(text(120)),
  /** ISO 3166-1, two capital letters. */
  country: clearable(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
  ),
  /** GSTIN, TRN or VAT number: letters and digits, kept in capitals. */
  taxNumber: clearable(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{5,20}$/),
  ),
  paymentTerms: clearable(text(500)),
  notes: clearable(text(2000)),
  active: z.boolean().default(true),
};

export const createVendorSchema = z.object(vendorFields).strict();
export const updateVendorSchema = z
  .object({ ...vendorFields, name: vendorFields.name.optional(), active: z.boolean().optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

/** A quantity with up to three decimals, more than nothing, as text ("1", "32", "2.5"). */
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "More than nothing" });

/**
 * What a vendor charges for a catalogue item from a day on: the price of one pack as the vendor sells it (minor
 * units, before tax), and how many of the item's own unit one pack holds (1 when it is sold by that unit).
 */
export const vendorPriceSchema = z
  .object({
    catalogItemId: z.uuid(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    packSize: quantity.default("1"),
    packLabel: clearable(text(60)),
    minPacks: clearable(quantity),
    leadDays: z.number().int().min(0).max(365).nullable().optional(),
    vendorCode: clearable(text(60)),
    validFrom: z.iso.date(),
    note: clearable(text(500)),
  })
  .strict();

export type CreateVendor = z.infer<typeof createVendorSchema>;
export type UpdateVendor = z.infer<typeof updateVendorSchema>;
export type VendorPriceInput = z.infer<typeof vendorPriceSchema>;
