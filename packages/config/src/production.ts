import { z } from "zod";
import { QUANTITY_UNITS } from "./catalogue.js";

/**
 * Production (PRD M12, Phase 5 S6). Pure data and validation shared by the database module, the API and the web
 * app. The lists must match the CHECK constraints of `app.production_orders`.
 */

/** The work a job goes through on the factory floor, in this order (P5-Q7). */
export const PRODUCTION_WORK_STAGES = [
  "cutting",
  "edge_banding",
  "assembly",
  "quality_check",
  "dispatch",
] as const;
export type ProductionWorkStage = (typeof PRODUCTION_WORK_STAGES)[number];

/** Where a production order stands: not started, at one of the stages, gone out, or given up. */
export const PRODUCTION_STAGES = ["planned", ...PRODUCTION_WORK_STAGES, "dispatched", "cancelled"] as const;
export type ProductionStage = (typeof PRODUCTION_STAGES)[number];

/** The stage after this one: from "planned" the first stage, from "dispatch" out of the door. Null at the end. */
export function nextProductionStage(stage: ProductionStage): ProductionStage | null {
  if (stage === "planned") return PRODUCTION_WORK_STAGES[0];
  if (stage === "dispatch") return "dispatched";
  const at = PRODUCTION_WORK_STAGES.indexOf(stage as ProductionWorkStage);
  return at === -1 ? null : (PRODUCTION_WORK_STAGES[at + 1] ?? null);
}

/** The stage a job is sent back to, one step: null where there is nothing before it, or it has gone out. */
export function previousProductionStage(stage: ProductionStage): ProductionStage | null {
  const at = PRODUCTION_WORK_STAGES.indexOf(stage as ProductionWorkStage);
  return at <= 0 ? null : (PRODUCTION_WORK_STAGES[at - 1] ?? null);
}

export const PRODUCTION_ITEMS_MAX = 100;
export const CUT_LIST_PARTS_MAX = 500;

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
/** A quantity of more than nothing with up to three decimals, as text ("12", "2.5"). */
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "More than nothing" });

/**
 * A production order as it is written: the project it is for, what is made, and (optionally) the line of a
 * contract's payment schedule that falls due when it is dispatched (P5-Q9).
 */
export const productionOrderSchema = z
  .object({
    projectId: z.uuid(),
    title: text(200),
    dueOn: z.iso.date().nullable().optional(),
    notes: clearable(text(2000)),
    contractId: z.uuid().nullable().optional(),
    paymentLine: z.number().int().min(0).max(99).nullable().optional(),
    items: z
      .array(
        z
          .object({
            description: text(200),
            quantity,
            unit: z.enum(QUANTITY_UNITS),
          })
          .strict(),
      )
      .min(1)
      .max(PRODUCTION_ITEMS_MAX),
  })
  .strict()
  .refine((b) => (b.contractId == null) === (b.paymentLine == null), {
    message: "A payment line belongs to a contract, and a contract is named for its payment line",
    path: ["paymentLine"],
  });
export type ProductionOrderInput = z.infer<typeof productionOrderSchema>;

/** Why a job is sent back one stage, and why it is given up. */
export const productionBackSchema = z.object({ reason: text(1000) }).strict();
export const productionCancelSchema = z.object({ reason: text(1000) }).strict();

/** A length in millimetres, more than nothing, with up to three decimals, as text. */
const millimetres = z
  .string()
  .trim()
  .regex(/^\d{1,7}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "More than nothing" });

/** One part of a cut list: its size in millimetres, how many, of what, and how many edges are banded. */
export const cutListPartSchema = z
  .object({
    part: text(120),
    lengthMm: millimetres,
    widthMm: millimetres,
    thicknessMm: millimetres,
    quantity: z.number().int().min(1).max(100000),
    material: text(120),
    /** How many of the two long edges, and of the two short ones, get an edge band. */
    bandLong: z.number().int().min(0).max(2).default(0),
    bandShort: z.number().int().min(0).max(2).default(0),
  })
  .strict();
export type CutListPart = z.infer<typeof cutListPartSchema>;

/** The whole cut list of a production order: it is replaced as one. An empty list takes it away. */
export const cutListSchema = z.object({ parts: z.array(cutListPartSchema).max(CUT_LIST_PARTS_MAX) }).strict();

/** A cut list as a CSV file's text, as it is exported and as a factory's spreadsheet can be saved. */
export const cutListImportSchema = z.object({ csv: z.string().min(1).max(200_000) }).strict();
