import { describe, expect, it } from "vitest";
import {
  COVER_BOXES_MAX,
  coverBoxSchema,
  coverPlanReadingSchema,
  planCropSchema,
  planReadingKey,
  startPlanReadingSchema,
} from "../src/plan-readings.js";

const box = (over: Record<string, number> = {}) => ({
  kind: "phone",
  box: { x0: 10, y0: 20, x1: 110, y1: 44, ...over },
});

describe("reading a plan's picture", () => {
  it("takes a box that has a width and a height, of a kind there is", () => {
    expect(coverBoxSchema.parse(box())).toEqual(box());
    expect(coverBoxSchema.parse({ ...box(), kind: "by_hand" }).kind).toBe("by_hand");
    // The rules pad a box by a few pixels, so it may start just outside the picture.
    expect(coverBoxSchema.safeParse(box({ x0: -3 })).success).toBe(true);
    expect(coverBoxSchema.safeParse(box({ x1: 10 })).success).toBe(false);
    expect(coverBoxSchema.safeParse(box({ y1: 5 })).success).toBe(false);
    expect(coverBoxSchema.safeParse(box({ x0: 1.5 })).success).toBe(false);
    expect(coverBoxSchema.safeParse({ ...box(), kind: "logo" }).success).toBe(false);
    expect(coverBoxSchema.safeParse({ ...box(), text: "98765 43210" }).success).toBe(false);
  });

  it("takes a crop inside the picture that keeps a fair part of it", () => {
    expect(planCropSchema.parse({ left: 0, top: 0, width: 0.6, height: 1 })).toEqual({
      left: 0,
      top: 0,
      width: 0.6,
      height: 1,
    });
    expect(planCropSchema.safeParse({ left: 0.5, top: 0, width: 0.6, height: 1 }).success).toBe(false);
    expect(planCropSchema.safeParse({ left: 0, top: 0, width: 0.01, height: 1 }).success).toBe(false);
    expect(planCropSchema.safeParse({ left: -0.1, top: 0, width: 0.5, height: 1 }).success).toBe(false);
    expect(startPlanReadingSchema.parse({})).toEqual({ crop: null });
    expect(startPlanReadingSchema.safeParse({ crop: null, language: "ta" }).success).toBe(false);
  });

  it("takes a person's whole list of boxes, up to a limit", () => {
    expect(coverPlanReadingSchema.parse({ boxes: [] })).toEqual({ boxes: [] });
    expect(
      coverPlanReadingSchema.parse({ boxes: [box(), { ...box(), kind: "by_hand" }] }).boxes,
    ).toHaveLength(2);
    const many = Array.from({ length: COVER_BOXES_MAX + 1 }, () => box());
    expect(coverPlanReadingSchema.safeParse({ boxes: many }).success).toBe(false);
    expect(coverPlanReadingSchema.safeParse({}).success).toBe(false);
  });

  it("keeps a reading's two copies under the workspace and the reading", () => {
    expect(planReadingKey("t-1", "r-1", "covered")).toBe("tenants/t-1/plan_readings/r-1/covered.png");
    expect(planReadingKey("t-1", "r-1", "prepared")).toBe("tenants/t-1/plan_readings/r-1/prepared.png");
  });
});
