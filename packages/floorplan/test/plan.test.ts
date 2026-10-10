import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  calibrate,
  FLOOR_PLAN_SCHEMA_VERSION,
  FloorPlanError,
  floorPlanJsonSchema,
  floorPlanSchema,
  isVerified,
  planFromRoomList,
  readFloorPlan,
  ScaleError,
  toPicture,
  toPlan,
  type FloorPlan,
} from "../src/index.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const plan = (): FloorPlan =>
  planFromRoomList([{ name: "Bedroom", type: "bedroom", widthUm: 4_000_000, lengthUm: 3_000_000 }], {
    id: ID,
  });
const errorOf = (run: () => unknown): FloorPlanError => {
  try {
    run();
  } catch (err) {
    if (err instanceof FloorPlanError) return err;
    throw err;
  }
  throw new Error("nothing was refused");
};

describe("the schema", () => {
  it("is what the checks were generated from", () => {
    // The guard `check-schema-freshness` runs the same check in CI.
    const script = fileURLToPath(new URL("../scripts/generate.mjs", import.meta.url));
    expect(() => execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" })).not.toThrow();
    expect(floorPlanJsonSchema.title).toBe("FloorPlan");
    expect(FLOOR_PLAN_SCHEMA_VERSION).toBe(floorPlanJsonSchema.properties.schemaVersion.const);
  });

  it("takes a full plan and gives the same back", () => {
    const full: FloorPlan = {
      ...plan(),
      source: { kind: "image", assetId: ID, sha256: "a".repeat(64), pageIndex: 0 },
      titleBlock: { planRef: "213/4", bhk: "3 Bed+3 Toi", statedAreaText: "1715 sft." },
      scale: calibrate(200, 3_048_000),
      verification: { status: "verified", verifiedBy: ID, verifiedAt: "2026-10-10T09:30:00+05:30" },
    };
    full.levels[0]?.openings.push({
      id: "d1",
      wallId: "w3",
      kind: "door",
      offsetUm: 300_000,
      widthUm: 900_000,
      heightUm: 2_100_000,
      swing: "in",
      hinge: "left",
      confidence: 0.8,
      provenance: { by: "ai", model: "a model", jobId: ID, editedAt: "2026-10-10T04:00:00Z" },
    });
    full.levels[0]?.fixtures.push({
      id: "f1",
      type: "wc",
      polygon: [
        { x: 200_000, y: 200_000 },
        { x: 600_000, y: 200_000 },
        { x: 600_000, y: 900_000 },
      ],
      provenance: { by: "manual" },
    });
    expect(readFloorPlan(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("refuses what it does not describe", () => {
    const base = plan();
    const bad: unknown[] = [
      { ...base, extra: true },
      { ...base, units: "mm" },
      { ...base, id: "not-an-id" },
      { ...base, levels: [] },
      { ...base, levels: [...base.levels, ...base.levels] },
      { ...base, source: { kind: "photo" } },
      { ...base, source: { kind: "image", sha256: "ABC" } },
      { ...base, scale: { status: "calibrated", umPerPixel: 0 } },
      { ...base, verification: { status: "verified", verifiedAt: "yesterday" } },
      {
        ...base,
        levels: [
          {
            ...base.levels[0],
            rooms: [
              {
                ...base.levels[0]?.rooms[0],
                polygon: [
                  { x: 0.5, y: 0 },
                  { x: 1, y: 1 },
                  { x: 0, y: 1 },
                ],
              },
            ],
          },
        ],
      },
      { ...base, levels: [{ ...base.levels[0], rooms: [{ ...base.levels[0]?.rooms[0], type: "garage" }] }] },
      { ...base, levels: [{ ...base.levels[0], rooms: [{ ...base.levels[0]?.rooms[0], confidence: 1.5 }] }] },
      { ...base, levels: [{ ...base.levels[0], walls: [{ ...base.levels[0]?.walls[0], thicknessUm: 10 }] }] },
    ];
    for (const data of bad)
      expect(floorPlanSchema.safeParse(data).success, JSON.stringify(data).slice(0, 80)).toBe(false);
    expect(floorPlanSchema.safeParse(base).success).toBe(true);
  });
});

describe("reading a plan that came from outside", () => {
  it("refuses what is not a plan, a version it does not know, and what does not match the schema", () => {
    for (const data of [null, "plan", 7, {}, { schemaVersion: "1" }, { schemaVersion: 1.5 }])
      expect(errorOf(() => readFloorPlan(data)).code).toBe("not_a_plan");
    expect(errorOf(() => readFloorPlan({ ...plan(), schemaVersion: 2 }))).toMatchObject({
      code: "unknown_version",
      message: "Floor plan schema version 2 is not known",
    });
    const wrong = errorOf(() => readFloorPlan({ ...plan(), units: "mm" }));
    expect(wrong.code).toBe("invalid");
    expect(wrong.message).toContain("units");
    expect(wrong.problems).toEqual([]);
    expect(wrong.name).toBe("FloorPlanError");
  });

  it("refuses a plan the schema takes but that cannot be drawn, and says why", () => {
    const base = plan();
    base.levels[0]?.openings.push({
      id: "d1",
      wallId: "nowhere",
      kind: "door",
      offsetUm: 0,
      widthUm: 900_000,
      provenance: { by: "manual" },
    });
    const err = errorOf(() => readFloorPlan(base));
    expect(err.code).toBe("invalid");
    expect(err.message).toBe("The floor plan cannot be drawn: opening_unknown_wall (d1)");
    expect(err.problems).toEqual([{ code: "opening_unknown_wall", id: "d1" }]);
  });

  it("lets only a plan a person has checked feed an estimate or a deck", () => {
    expect(isVerified(plan())).toBe(false);
    expect(isVerified({ verification: { status: "ai_unverified" } })).toBe(false);
    expect(isVerified({ verification: { status: "verified" } })).toBe(true);
  });
});

describe("the scale of a traced plan", () => {
  it("comes from one known measurement, and turns pixels into the flat and back", () => {
    // A wall of ten feet is 200 pixels long on the picture.
    const scale = calibrate(200, 3_048_000);
    expect(scale).toEqual({
      status: "calibrated",
      umPerPixel: 15_240,
      calibratedFrom: { pixelLength: 200, realLengthUm: 3_048_000 },
    });
    expect(toPlan(scale, { x: 100.4, y: 50 })).toEqual({ x: 1_530_096, y: 762_000 });
    expect(toPicture(scale, { x: 1_524_000, y: 762_000 })).toEqual({ x: 100, y: 50 });
  });

  it("needs a length above nothing, and a plan that has a scale", () => {
    for (const [pixels, real] of [
      [0, 1_000],
      [-5, 1_000],
      [Number.NaN, 1_000],
      [Number.POSITIVE_INFINITY, 1_000],
      [10, 0],
      [10, 1.5],
    ] as const)
      expect(() => calibrate(pixels, real), `${String(pixels)} ${String(real)}`).toThrow(ScaleError);
    expect(() => toPlan({ status: "uncalibrated" }, { x: 1, y: 1 })).toThrow("The plan has no scale yet");
    expect(() => toPlan({ status: "calibrated" }, { x: 1, y: 1 })).toThrow(ScaleError);
    expect(() => toPicture({ status: "uncalibrated" }, { x: 1, y: 1 })).toThrow(ScaleError);
    expect(new ScaleError("no_length").code).toBe("no_length");
  });
});
