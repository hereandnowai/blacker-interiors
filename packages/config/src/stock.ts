import { z } from "zod";

/**
 * Stock (PRD M11, Phase 5 S2). Pure data and validation shared by the database module, the API and the web app.
 * The lists must match the CHECK constraints of `app.stock_locations` and `app.stock_movements`.
 */
export const STOCK_LOCATION_KINDS = ["store", "site"] as const;
export type StockLocationKind = (typeof STOCK_LOCATION_KINDS)[number];

/**
 * What a movement was. `opening`: stock found when counting starts. `receipt` and `vendor_return`: goods from and
 * back to a vendor. `issue` and `return`: out to work on a project, and back from it. `transfer_out` and
 * `transfer_in`: the two halves of a move between places. `adjustment`: a correction after a count, up or down.
 */
export const STOCK_MOVEMENT_KINDS = [
  "opening",
  "receipt",
  "vendor_return",
  "issue",
  "return",
  "transfer_out",
  "transfer_in",
  "adjustment",
] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];

/** The movements a person records by hand; the others come from goods received and from transfers. */
export const MANUAL_STOCK_MOVEMENTS = ["opening", "issue", "return", "adjustment"] as const;
export type ManualStockMovement = (typeof MANUAL_STOCK_MOVEMENTS)[number];

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();

/** A quantity of more than nothing with up to three decimals, as text ("12", "2.5"). */
export const stockQuantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "More than nothing" });

/** A store, by its name. A project's site is made by the first movement to it, not here. */
export const createStockLocationSchema = z.object({ name: text(120) }).strict();
export const updateStockLocationSchema = z
  .object({ name: text(120).optional(), active: z.boolean().optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

/** Where: a place by its id, or the site of a project (made when it is first used). */
const place = { locationId: z.uuid().optional(), siteOfProjectId: z.uuid().optional() };
const onePlace = (b: { locationId?: string | undefined; siteOfProjectId?: string | undefined }): boolean =>
  (b.locationId === undefined) !== (b.siteOfProjectId === undefined);

/**
 * A movement recorded by hand. The quantity is always more than nothing; `issue` takes it out and `return`,
 * `opening` bring it in. An `adjustment` says which way with `direction`. An issue or a return names the project
 * the material went to or came back from.
 */
export const stockMovementSchema = z
  .object({
    kind: z.enum(MANUAL_STOCK_MOVEMENTS),
    ...place,
    catalogItemId: z.uuid(),
    quantity: stockQuantitySchema,
    direction: z.enum(["in", "out"]).optional(),
    projectId: z.uuid().optional(),
    /** The production order an issue is for, or a return comes back from; its project is then the movement's. */
    productionOrderId: z.uuid().optional(),
    movedOn: z.iso.date().optional(),
    note: clearable(text(500)),
  })
  .strict()
  .refine(onePlace, { message: "Name one place", path: ["locationId"] })
  .refine((b) => b.productionOrderId === undefined || b.kind === "issue" || b.kind === "return", {
    message: "Only an issue or a return names a production order",
    path: ["productionOrderId"],
  })
  .refine((b) => (b.kind === "adjustment") === (b.direction !== undefined), {
    message: "An adjustment, and only an adjustment, says which way",
    path: ["direction"],
  })
  .refine(
    (b) =>
      (b.kind !== "issue" && b.kind !== "return") ||
      b.projectId !== undefined ||
      b.productionOrderId !== undefined,
    {
      message: "An issue or a return names the project, or the production order it is for",
      path: ["projectId"],
    },
  )
  .refine((b) => b.kind === "issue" || b.kind === "return" || b.projectId === undefined, {
    message: "Only an issue or a return names a project",
    path: ["projectId"],
  });

/** A move of stock from one place to another. */
export const stockTransferSchema = z
  .object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid().optional(),
    toSiteOfProjectId: z.uuid().optional(),
    catalogItemId: z.uuid(),
    quantity: stockQuantitySchema,
    movedOn: z.iso.date().optional(),
    note: clearable(text(500)),
  })
  .strict()
  .refine((b) => (b.toLocationId === undefined) !== (b.toSiteOfProjectId === undefined), {
    message: "Name one place to move it to",
    path: ["toLocationId"],
  })
  .refine((b) => b.toLocationId !== b.fromLocationId, {
    message: "The two places are the same",
    path: ["toLocationId"],
  });

/** The level below which an item is running low, over all places together; null takes the level away. */
export const reorderLevelSchema = z
  .object({
    level: z
      .string()
      .trim()
      .regex(/^\d{1,9}(\.\d{1,3})?$/)
      .nullable(),
  })
  .strict();

export type StockMovementInput = z.infer<typeof stockMovementSchema>;
export type StockTransferInput = z.infer<typeof stockTransferSchema>;

/** How many materials a recipe may list. */
export const RECIPE_LINES_MAX = 40;

/**
 * A catalogue item's recipe: what one unit of it uses of each material (in the material's own unit, more than
 * nothing, up to four decimals) and the wastage to add (0 to 100 percent, up to two decimals). A material is
 * listed once. An empty list takes the recipe away.
 */
export const recipeSchema = z
  .object({
    materials: z
      .array(
        z
          .object({
            materialId: z.uuid(),
            perUnit: z
              .string()
              .trim()
              .regex(/^\d{1,9}(\.\d{1,4})?$/)
              .refine((v) => Number(v) > 0, { message: "More than nothing" }),
            wastagePercent: z
              .string()
              .trim()
              .regex(/^\d{1,3}(\.\d{1,2})?$/)
              .refine((v) => Number(v) <= 100, { message: "At most 100" })
              .default("0"),
          })
          .strict(),
      )
      .max(RECIPE_LINES_MAX),
  })
  .strict()
  .refine((b) => new Set(b.materials.map((m) => m.materialId)).size === b.materials.length, {
    message: "A material is listed once",
    path: ["materials"],
  });
export type RecipeInput = z.infer<typeof recipeSchema>;
