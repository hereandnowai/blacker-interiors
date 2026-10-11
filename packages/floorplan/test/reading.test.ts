import { describe, expect, it } from "vitest";
import { planReadingSchema, roomSchema, type PlanReading } from "../src/index.js";
import { checkReading, parsePlanReading } from "../src/reading.js";

type ReadRoom = PlanReading["rooms"][number];
const room = (over: Partial<ReadRoom> = {}): ReadRoom => ({
  name: "BED ROOM",
  type: "bedroom",
  width: `10'0"`,
  length: `12'0"`,
  sure: true,
  ...over,
});
/** Something a model might answer with that is not what was asked for. */
const odd = (over: Record<string, unknown>): unknown => ({ ...room(), ...over });

describe("what AI read from a plan's picture", () => {
  it("is taken only in the shape that was asked for", () => {
    expect(parsePlanReading({ rooms: [room()], unit: "ft" })).toEqual({ rooms: [room()], unit: "ft" });
    expect(
      parsePlanReading({ rooms: [{ name: "BED ROOM", type: "bedroom", sure: true }] })?.rooms[0],
    ).toEqual({
      name: "BED ROOM",
      type: "bedroom",
      sure: true,
    });
    // No rooms, an unknown kind of room, a field that was not asked for, or something else altogether.
    for (const bad of [
      { rooms: [] },
      { rooms: [odd({ type: "garage" })] },
      { rooms: [odd({ price: "1,00,000" })] },
      { rooms: [room()], comment: "A lovely flat" },
      { rooms: [odd({ sure: "yes" })] },
      "BED ROOM 10x12",
      null,
    ])
      expect(parsePlanReading(bad)).toBeNull();
  });

  it("knows the same kinds of room as a plan does", () => {
    const read = planReadingSchema.shape.rooms.element.shape.type.options;
    expect([...read]).toEqual([...roomSchema.shape.type.options]);
  });

  it("becomes the typed room list, with every line that needs a second look marked", () => {
    const checked = checkReading(
      {
        rooms: [
          room(),
          room({ name: " KITCHEN ", type: "kitchen", width: "8'6\"", length: "ten feet" }),
          room({ name: "TOILET", type: "toilet", sure: false }),
          { name: "BALCONY", type: "balcony", sure: true },
          room({ name: "LIVING", type: "living", width: "3505", length: "4382" }),
        ],
        unit: "mm",
      },
      "ft",
    );
    expect(checked.rows).toEqual([
      { name: "BED ROOM", type: "bedroom", width: `10'0"`, length: `12'0"` },
      { name: "KITCHEN", type: "kitchen", width: `8'6"`, length: "ten feet" },
      { name: "TOILET", type: "toilet", width: `10'0"`, length: `12'0"` },
      { name: "BALCONY", type: "balcony", width: "", length: "" },
      { name: "LIVING", type: "living", width: "3505", length: "4382" },
    ]);
    // A size that is no length, a room the model was unsure of, a room without sizes.
    expect(checked.unsure).toEqual([1, 2, 3]);
    // Bare numbers are read in the unit the drawing showed.
    expect(checked.bareUnit).toBe("mm");
  });

  it("reads bare numbers in the workspace's unit when the drawing did not show one", () => {
    const bare: PlanReading = { rooms: [room({ width: "10", length: "12" })] };
    expect(checkReading({ ...bare, unit: "unknown" }, "ft")).toMatchObject({ bareUnit: "ft", unsure: [] });
    expect(checkReading(bare, "m").bareUnit).toBe("m");
    // The same numbers in millimetres are far too small for a room: marked.
    expect(checkReading(bare, "mm").unsure).toEqual([0]);
  });
});
