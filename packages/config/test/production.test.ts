import { describe, expect, it } from "vitest";
import {
  cutListImportSchema,
  cutListPartSchema,
  cutListSchema,
  nextProductionStage,
  previousProductionStage,
  PRODUCTION_STAGES,
  PRODUCTION_WORK_STAGES,
  productionBackSchema,
  productionCancelSchema,
  productionOrderSchema,
  stockMovementSchema,
} from "../src/index.js";

const PROJECT = "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b";
const CONTRACT = "7a1d4c2e-5b6f-4d3a-8c9e-1f2a3b4c5d6e";
const ITEM = "3f2c1b8e-0d4a-4c8e-9a51-2b7f6c1d9e10";
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

describe("the stages of production", () => {
  it("go from planned through the five stages of work to dispatched, one at a time", () => {
    const walked = ["planned"];
    for (let stage = nextProductionStage("planned"); stage; stage = nextProductionStage(stage))
      walked.push(stage);
    expect(walked).toEqual(["planned", ...PRODUCTION_WORK_STAGES, "dispatched"]);
    expect(nextProductionStage("dispatched")).toBeNull();
    expect(nextProductionStage("cancelled")).toBeNull();
    expect(PRODUCTION_STAGES).toEqual([...walked, "cancelled"]);
  });

  it("go back one stage of work, and no further than the first", () => {
    expect(previousProductionStage("quality_check")).toBe("assembly");
    expect(previousProductionStage("dispatch")).toBe("quality_check");
    expect(previousProductionStage("edge_banding")).toBe("cutting");
    for (const stage of ["planned", "cutting", "dispatched", "cancelled"] as const)
      expect(previousProductionStage(stage), stage).toBeNull();
  });
});

describe("a production order", () => {
  const item = { description: "Wardrobe, 3 doors", quantity: "2", unit: "no" };

  it("is for a project, says what is made, and may name a payment line of a contract", () => {
    expect(productionOrderSchema.parse({ projectId: PROJECT, title: " Wardrobes ", items: [item] })).toEqual({
      projectId: PROJECT,
      title: "Wardrobes",
      items: [item],
    });
    expect(
      productionOrderSchema.parse({
        projectId: PROJECT,
        title: "Wardrobes",
        dueOn: "2026-11-20",
        notes: " ",
        contractId: CONTRACT,
        paymentLine: 1,
        items: [item, { description: "Loft shutters", quantity: "36.5", unit: "sqft" }],
      }),
    ).toMatchObject({ dueOn: "2026-11-20", notes: null, contractId: CONTRACT, paymentLine: 1 });
    const order = { projectId: PROJECT, title: "Wardrobes", items: [item] };
    for (const bad of [
      {},
      { ...order, projectId: "x" },
      { ...order, title: " " },
      { ...order, items: [] },
      { ...order, items: [{ ...item, quantity: "0" }] },
      { ...order, items: [{ ...item, quantity: "1.2345" }] },
      { ...order, items: [{ ...item, unit: "bucket" }] },
      { ...order, items: [{ ...item, description: "" }] },
      { ...order, items: Array.from({ length: 101 }, () => item) },
      { ...order, dueOn: "soon" },
      // A payment line and its contract come together.
      { ...order, contractId: CONTRACT },
      { ...order, paymentLine: 1 },
      { ...order, contractId: CONTRACT, paymentLine: -1 },
      { ...order, contractId: CONTRACT, paymentLine: 1.5 },
      { ...order, more: true },
    ])
      expect(ok(productionOrderSchema, bad), JSON.stringify(bad).slice(0, 120)).toBe(false);
  });

  it("goes back or is given up with a reason", () => {
    expect(productionBackSchema.parse({ reason: " A door is scratched " })).toEqual({
      reason: "A door is scratched",
    });
    expect(ok(productionCancelSchema, { reason: "Dropped" })).toBe(true);
    for (const schema of [productionBackSchema, productionCancelSchema]) {
      expect(ok(schema, {})).toBe(false);
      expect(ok(schema, { reason: " " })).toBe(false);
      expect(ok(schema, { reason: "x".repeat(1001) })).toBe(false);
    }
  });
});

describe("a cut list", () => {
  const part = {
    part: "Side panel",
    lengthMm: "2100",
    widthMm: "560",
    thicknessMm: "18",
    quantity: 2,
    material: "Plywood BWP",
  };

  it("lists parts by size in millimetres, how many, of what, and which edges are banded", () => {
    expect(cutListPartSchema.parse(part)).toEqual({ ...part, bandLong: 0, bandShort: 0 });
    expect(cutListPartSchema.parse({ ...part, lengthMm: "864.5", bandLong: 2, bandShort: 1 })).toMatchObject({
      lengthMm: "864.5",
      bandLong: 2,
      bandShort: 1,
    });
    for (const bad of [
      { ...part, part: "" },
      { ...part, lengthMm: "0" },
      { ...part, widthMm: "-5" },
      { ...part, thicknessMm: "18.1234" },
      { ...part, lengthMm: 2100 },
      { ...part, quantity: 0 },
      { ...part, quantity: 2.5 },
      { ...part, quantity: 100001 },
      { ...part, material: " " },
      { ...part, bandLong: 3 },
      { ...part, bandShort: -1 },
      { ...part, grain: "long" },
    ])
      expect(ok(cutListPartSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it("is replaced as a whole, typed or from a file's text", () => {
    expect(ok(cutListSchema, { parts: [] })).toBe(true);
    expect(ok(cutListSchema, { parts: [part] })).toBe(true);
    expect(ok(cutListSchema, {})).toBe(false);
    expect(ok(cutListSchema, { parts: Array.from({ length: 501 }, () => part) })).toBe(false);
    expect(ok(cutListImportSchema, { csv: "Side,2100,560,18,2,Plywood" })).toBe(true);
    expect(ok(cutListImportSchema, { csv: "" })).toBe(false);
    expect(ok(cutListImportSchema, { csv: "x".repeat(200_001) })).toBe(false);
  });
});

describe("materials for a production order", () => {
  const issue = { kind: "issue", locationId: CONTRACT, catalogItemId: ITEM, quantity: "5" };

  it("are an issue or a return that names the order, which stands for its project", () => {
    expect(ok(stockMovementSchema, { ...issue, productionOrderId: PROJECT })).toBe(true);
    expect(ok(stockMovementSchema, { ...issue, kind: "return", productionOrderId: PROJECT })).toBe(true);
    expect(ok(stockMovementSchema, { ...issue, projectId: PROJECT, productionOrderId: CONTRACT })).toBe(true);
    // Without either, an issue goes nowhere.
    expect(ok(stockMovementSchema, issue)).toBe(false);
    expect(ok(stockMovementSchema, { ...issue, kind: "opening", productionOrderId: PROJECT })).toBe(false);
    expect(ok(stockMovementSchema, { ...issue, productionOrderId: "x" })).toBe(false);
  });
});
