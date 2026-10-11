import { z } from "zod";

/**
 * Reading a floor plan's picture (Phase 3 S12 and S13; ADR-0011): what is personal on it is covered on our own
 * server first, and only the covered copy may be sent to AI. The lists here must match the CHECK constraints of
 * `app.plan_readings`.
 */
export const PLAN_READING_STATUSES = [
  "waiting",
  "review",
  "ready",
  "reading",
  "read",
  "by_hand",
  "failed",
] as const;
export type PlanReadingStatus = (typeof PLAN_READING_STATUSES)[number];

/** What a box covers: something the rules found, or a box a person drew. */
export const COVER_KINDS = ["phone", "email", "id_number", "name", "address", "by_hand"] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

export const REVIEW_REASONS = ["little_text", "low_confidence", "unsure_personal", "dense_text"] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

/** How many boxes one picture may carry. */
export const COVER_BOXES_MAX = 300;

const pixel = z.number().int().min(-50).max(10_050);
/** A box in the pixels of the picture as it was worked on. */
export const coverBoxSchema = z
  .object({
    kind: z.enum(COVER_KINDS),
    box: z
      .object({ x0: pixel, y0: pixel, x1: pixel, y1: pixel })
      .strict()
      .refine((b) => b.x1 > b.x0 && b.y1 > b.y0, "a box has a width and a height"),
  })
  .strict();
export type CoverBox = z.infer<typeof coverBoxSchema>;

const fraction = z.number().min(0).max(1);
/** The part of the picture the person kept, in fractions of its width and height. At least a twentieth each way. */
export const planCropSchema = z
  .object({ left: fraction, top: fraction, width: fraction, height: fraction })
  .strict()
  .refine((c) => c.width >= 0.05 && c.height >= 0.05, "the kept part is too small")
  .refine((c) => c.left + c.width <= 1.0001 && c.top + c.height <= 1.0001, "the kept part reaches outside");
export type PlanCrop = z.infer<typeof planCropSchema>;

/** Starts a reading of a floor plan's picture. */
export const startPlanReadingSchema = z.object({ crop: planCropSchema.nullable().default(null) }).strict();
export type StartPlanReadingInput = z.infer<typeof startPlanReadingSchema>;

/** A person's say on what is covered: the whole list of boxes, as they should be. */
export const coverPlanReadingSchema = z
  .object({ boxes: z.array(coverBoxSchema).max(COVER_BOXES_MAX) })
  .strict();
export type CoverPlanReadingInput = z.infer<typeof coverPlanReadingSchema>;

/** Where a reading's two copies are kept: the picture as worked on (for the person who checks), and the covered one. */
export const planReadingKey = (tenantId: string, readingId: string, copy: "prepared" | "covered"): string =>
  `tenants/${tenantId}/plan_readings/${readingId}/${copy}.png`;
