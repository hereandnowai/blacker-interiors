import { describe, expect, it } from "vitest";
import {
  areaIn,
  floorPlanSchema,
  levelAreaUm2,
  levelProblems,
  parseStatedDimensions,
  planFromRoomList,
  polygonProblems,
  readFloorPlan,
  roomAreaUm2,
  RoomListError,
  wallsOfRoom,
  type RoomListEntry,
} from "../src/index.js";
import { REFERENCE_ROOMS, REFERENCE_TOTAL_SQFT } from "./fixtures/reference-213-4.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const room = (name: string, widthUm: number, lengthUm: number): RoomListEntry => ({
  name,
  type: "bedroom",
  widthUm,
  lengthUm,
});

describe("a plan from a typed list of rooms", () => {
  it("makes one room of its stated size, with four walls around it", () => {
    const plan = planFromRoomList([{ ...room("Bedroom", 4_000_000, 3_000_000), statedText: " 4 m x 3 m " }], {
      id: ID,
    });
    expect(plan).toMatchObject({
      schemaVersion: 1,
      id: ID,
      units: "um",
      source: { kind: "form" },
      scale: { status: "calibrated" },
      verification: { status: "draft" },
    });
    const level = plan.levels[0];
    expect(level?.rooms).toEqual([
      {
        id: "r1",
        name: "Bedroom",
        type: "bedroom",
        polygon: [
          { x: 150_000, y: 150_000 },
          { x: 4_150_000, y: 150_000 },
          { x: 4_150_000, y: 3_150_000 },
          { x: 150_000, y: 3_150_000 },
        ],
        statedDimensions: { text: "4 m x 3 m", widthUm: 4_000_000, heightUm: 3_000_000 },
        provenance: { by: "form" },
      },
    ]);
    // Centre lines half a thickness outside the room, closing the corners.
    expect(level?.walls.map((w) => [w.id, w.start, w.end, w.kind])).toEqual([
      ["w1", { x: 0, y: 75_000 }, { x: 4_300_000, y: 75_000 }, "external"],
      ["w2", { x: 0, y: 3_225_000 }, { x: 4_300_000, y: 3_225_000 }, "external"],
      ["w3", { x: 75_000, y: 0 }, { x: 75_000, y: 3_300_000 }, "external"],
      ["w4", { x: 4_225_000, y: 0 }, { x: 4_225_000, y: 3_300_000 }, "external"],
    ]);
    expect(level?.walls.every((w) => w.thicknessUm === 150_000 && w.provenance.by === "form")).toBe(true);
    // It is a plan the schema takes, and one that can be drawn.
    expect(readFloorPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });

  it("sets rooms side by side, with one wall between two of them", () => {
    const plan = planFromRoomList([room("A", 3_000_000, 3_000_000), room("B", 2_000_000, 3_000_000)], {
      id: ID,
      wallThicknessUm: 100_000,
    });
    const level = plan.levels[0];
    expect(level?.rooms.map((r) => r.polygon[0])).toEqual([
      { x: 100_000, y: 100_000 },
      { x: 3_200_000, y: 100_000 },
    ]);
    const upright = level?.walls.filter((w) => w.start.x === w.end.x).map((w) => [w.start.x, w.kind]);
    expect(upright).toEqual([
      [50_000, "external"],
      [3_150_000, "internal"],
      [5_250_000, "external"],
    ]);
    // Along the top each room has its own stretch of outer wall; they meet over the wall between the rooms.
    const top = level?.walls.filter((w) => w.start.y === 50_000 && w.end.y === 50_000);
    expect(top?.map((w) => [w.start.x, w.end.x, w.kind])).toEqual([
      [0, 3_200_000, "external"],
      [3_100_000, 5_300_000, "external"],
    ]);
    expect(levelProblems(plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] })).toEqual([]);
  });

  it("starts a new row when a row is full, and shares the wall between the rows", () => {
    const plan = planFromRoomList(
      [room("A", 3_000_000, 3_000_000), room("B", 3_000_000, 2_000_000), room("C", 3_000_000, 3_000_000)],
      { id: ID, wallThicknessUm: 100_000, rowWidthUm: 6_200_000 },
    );
    const level = plan.levels[0];
    expect(level?.rooms.map((r) => r.polygon[0])).toEqual([
      { x: 100_000, y: 100_000 },
      { x: 3_200_000, y: 100_000 },
      // Below the deepest room of the first row.
      { x: 100_000, y: 3_200_000 },
    ]);
    const between = level?.walls.find((w) => w.start.y === 3_150_000 && w.end.y === 3_150_000);
    expect(between).toMatchObject({ start: { x: 0 }, end: { x: 3_200_000 }, kind: "internal" });
    // The shallower room of the first row has its own wall below it.
    expect(
      level?.walls.some((w) => w.start.y === 2_150_000 && w.end.y === 2_150_000 && w.kind === "external"),
    ).toBe(true);
    // A room wider than the row still gets a row of its own.
    const wide = planFromRoomList([room("A", 1_000_000, 1_000_000), room("Hall", 9_000_000, 1_000_000)], {
      id: ID,
      rowWidthUm: 2_000_000,
    });
    expect(wide.levels[0]?.rooms[1]?.polygon[0]).toEqual({ x: 150_000, y: 1_300_000 });
  });

  it("refuses an empty list, a size that is not a whole length, and a wall it cannot halve", () => {
    const code = (run: () => unknown): unknown => {
      try {
        run();
      } catch (err) {
        return err instanceof RoomListError ? [err.code, err.index] : err;
      }
      return "no error";
    };
    expect(code(() => planFromRoomList([], { id: ID }))).toEqual(["no_rooms", null]);
    expect(
      code(() => planFromRoomList([room("A", 1_000_000, 1_000_000), room("B", 0, 1_000_000)], { id: ID })),
    ).toEqual(["bad_size", 1]);
    expect(code(() => planFromRoomList([room("A", 1_000_000.5, 1_000_000)], { id: ID }))).toEqual([
      "bad_size",
      0,
    ]);
    expect(code(() => planFromRoomList([room("A", 1_000_000, 200_000_000)], { id: ID }))).toEqual([
      "bad_size",
      0,
    ]);
    for (const wallThicknessUm of [150_001, 500, 3_000_000, 100_000.5])
      expect(
        code(() => planFromRoomList([room("A", 1_000_000, 1_000_000)], { id: ID, wallThicknessUm })),
      ).toEqual(["bad_wall", null]);
    expect(new RoomListError("bad_size", 1).message).toBe("Room list: bad_size (room 2)");
    expect(new RoomListError("no_rooms", null).message).toBe("Room list: no_rooms");
  });
});

describe("the reference plan 213/4, as a room list", () => {
  const entries = REFERENCE_ROOMS.map((r): RoomListEntry => {
    const size = parseStatedDimensions(r.stated);
    if (!size) throw new Error(`The stated size of ${r.name} does not read: ${r.stated}`);
    return {
      name: r.name,
      type: r.type,
      widthUm: size.widthUm,
      lengthUm: size.heightUm,
      statedText: r.stated,
    };
  });
  const plan = planFromRoomList(entries, { id: ID });
  const level = plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] };

  it("gives every room the area its stated size comes to", () => {
    expect(level.rooms.map((r) => [r.name, areaIn(roomAreaUm2(r), "sqft")])).toEqual(
      REFERENCE_ROOMS.map((r) => [r.name, r.sqft]),
    );
    // ADR-0005: 10' x 12' is 120 sq.ft.
    expect(areaIn(roomAreaUm2(level.rooms[2] ?? { polygon: [] }), "sqft")).toBe("120.00");
    expect(areaIn(levelAreaUm2(level), "sqft")).toBe(REFERENCE_TOTAL_SQFT);
  });

  it("is a plan that can be drawn, with a wall along every side of every room", () => {
    expect(floorPlanSchema.safeParse(plan).success).toBe(true);
    expect(levelProblems(level)).toEqual([]);
    for (const r of level.rooms) {
      expect(polygonProblems(r.polygon), r.name).toEqual([]);
      expect(new Set(wallsOfRoom(level, r).map((w) => w.edge)), r.name).toEqual(new Set([0, 1, 2, 3]));
    }
    // No two rooms lie over each other.
    const boxes = level.rooms.map((r) => r.polygon);
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) {
        const apart =
          (a[1]?.x ?? 0) <= (b[0]?.x ?? 0) ||
          (b[1]?.x ?? 0) <= (a[0]?.x ?? 0) ||
          (a[2]?.y ?? 0) <= (b[0]?.y ?? 0) ||
          (b[2]?.y ?? 0) <= (a[0]?.y ?? 0);
        expect(apart).toBe(true);
      }
  });
});
