import { describe, expect, it } from "vitest";
import {
  convexInside,
  convexOverlap,
  furnishRoom,
  placeOnWall,
  placementProblems,
  parseStatedDimensions,
  planFromRoomList,
  ROOM_STARTERS,
  type FurnishedPiece,
  type Level,
  type Opening,
  type Room,
} from "../src/index.js";
import { REFERENCE_ROOMS } from "./fixtures/reference-213-4.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const manual = { by: "manual" } as const;
/** A room of a kind, so wide and deep, on a plan of its own. */
function roomPlan(type: Room["type"], widthUm: number, lengthUm: number): { level: Level; room: Room } {
  const plan = planFromRoomList([{ name: "Room", type, widthUm, lengthUm }], { id: ID });
  const level = plan.levels[0];
  const room = level?.rooms[0];
  if (!level || !room) throw new Error("the plan has no room");
  return { level, room };
}
const kinds = (pieces: readonly FurnishedPiece[]): string[] => pieces.map((p) => p.kind);
const piece = (pieces: readonly FurnishedPiece[], kind: string): FurnishedPiece => {
  const found = pieces.find((p) => p.kind === kind);
  if (!found) throw new Error(`no ${kind} was placed`);
  return found;
};
/** Everything a furnishing must hold to: inside the room, and nothing that stands on the floor over anything else. */
function expectSound(
  level: Level,
  room: Room,
  placed: readonly FurnishedPiece[],
  hanging: string[] = [],
): void {
  const standing = placed.filter((p) => p.kind !== "rug" && !hanging.includes(p.kind));
  for (const p of placed) expect(convexInside(p.polygon, room.polygon), `${p.kind} is inside`).toBe(true);
  for (const [i, a] of standing.entries())
    for (const b of standing.slice(i + 1))
      expect(convexOverlap(a.polygon, b.polygon), `${a.kind} over ${b.kind}`).toBe(false);
  // And the engine's own judge agrees for every piece at a wall, with all the others standing.
  for (const p of standing) {
    if (!p.wall) continue;
    const size = { widthUm: p.widthUm, depthUm: p.depthUm };
    const at = placeOnWall(level, room, p.wall.wallId, p.wall.fromCornerUm, size);
    if (!at) throw new Error(`${p.kind} names a wall that is not the room's`);
    const others = standing.filter((o) => o !== p).map((o) => ({ polygon: o.polygon }));
    expect(placementProblems(level, room, at, size, others), p.kind).toEqual([]);
  }
}

describe("a first furnishing of a room, by rule", () => {
  it("gives a bedroom its wardrobe with a loft above, a cot and a study table, each where it fits", () => {
    const { level, room } = roomPlan("bedroom", 4_000_000, 3_600_000);
    const { placed, left } = furnishRoom(level, room);
    expect(kinds(placed)).toEqual(["wardrobe", "loft", "cot", "study_table"]);
    expect(left).toEqual([]);
    expectSound(level, room, placed, ["loft"]);
    // The wardrobe is as wide as it wanted to be, and in a corner of the longest wall.
    const wardrobe = piece(placed, "wardrobe");
    expect(wardrobe).toMatchObject({ widthUm: 1_800_000, depthUm: 600_000, floor: null });
    expect(wardrobe.wall?.fromCornerUm).toBe(0);
    // The loft hangs over it: the same wall, the same place, as wide.
    expect(piece(placed, "loft")).toMatchObject({ wall: wardrobe.wall, widthUm: wardrobe.widthUm });
  });

  it("is the same every time for the same room", () => {
    const a = roomPlan("master_bedroom", 4_200_000, 3_900_000);
    const b = roomPlan("master_bedroom", 4_200_000, 3_900_000);
    expect(furnishRoom(a.level, a.room)).toEqual(furnishRoom(b.level, b.room));
  });

  it("keeps clear of doors and windows", () => {
    const { level, room } = roomPlan("bedroom", 4_000_000, 3_600_000);
    const first = furnishRoom(level, room);
    const wardrobe = piece(first.placed, "wardrobe");
    // A door where the wardrobe stood: the wardrobe goes elsewhere, and nothing stands in the door's way.
    const door: Opening = {
      id: "o1",
      wallId: wardrobe.wall?.wallId ?? "",
      kind: "door",
      offsetUm: 200_000,
      widthUm: 900_000,
      heightUm: 2_100_000,
      sillUm: 0,
      provenance: manual,
    };
    const withDoor: Level = { ...level, openings: [door] };
    const again = furnishRoom(withDoor, room);
    expect(kinds(again.placed)).toContain("wardrobe");
    expect(piece(again.placed, "wardrobe").wall).not.toEqual(wardrobe.wall);
    expectSound(withDoor, room, again.placed, ["loft"]);
  });

  it("cuts a piece narrower where the room is small, and leaves out what fits nowhere", () => {
    const small = roomPlan("bedroom", 2_400_000, 2_700_000);
    const fitted = furnishRoom(small.level, small.room);
    expectSound(small.level, small.room, fitted.placed, ["loft"]);
    // The wardrobe keeps its width; the cot and the table are cut down to what the room leaves them.
    expect(fitted.placed.map((p) => [p.kind, p.widthUm])).toEqual([
      ["wardrobe", 1_800_000],
      ["loft", 1_800_000],
      ["cot", 1_200_000],
      ["study_table", 900_000],
    ]);
    expect(fitted.left).toEqual([]);
    // A smaller room still: there is no place for a cot of any width it may have, so it is left out.
    const smaller = roomPlan("bedroom", 2_100_000, 2_400_000);
    const less = furnishRoom(smaller.level, smaller.room);
    expectSound(smaller.level, smaller.room, less.placed, ["loft"]);
    expect(kinds(less.placed)).toEqual(["wardrobe", "loft", "study_table"]);
    expect(less.left).toEqual(["cot"]);
    // A room too small for anything gets nothing, and says what it did not get; a loft has nothing to hang over.
    const tiny = roomPlan("bedroom", 1_000_000, 1_000_000);
    expect(furnishRoom(tiny.level, tiny.room)).toEqual({
      placed: [],
      left: ["wardrobe", "loft", "cot", "study_table"],
    });
  });

  it("lines a kitchen wall with base units and wall units above them, and stands a tall unit beside", () => {
    const { level, room } = roomPlan("kitchen", 3_000_000, 2_700_000);
    const { placed, left } = furnishRoom(level, room);
    expect(kinds(placed)).toEqual(["base_unit", "wall_unit", "tall_unit"]);
    expect(left).toEqual([]);
    expectSound(level, room, placed, ["wall_unit"]);
    expect(piece(placed, "wall_unit")).toMatchObject({
      wall: piece(placed, "base_unit").wall,
      widthUm: piece(placed, "base_unit").widthUm,
      depthUm: 350_000,
    });
  });

  it("puts what stands free in the middle: a rug under the living room, a table in the dining room", () => {
    const living = roomPlan("living", 4_500_000, 3_600_000);
    const lived = furnishRoom(living.level, living.room);
    expect(kinds(lived.placed)).toEqual(["tv_unit", "sofa", "rug", "shoe_rack"]);
    expectSound(living.level, living.room, lived.placed);
    // In the middle of the room's own box, lying along its longer side; nothing is in a rug's way.
    expect(piece(lived.placed, "rug")).toMatchObject({
      wall: null,
      floor: { xUm: 2_250_000, yUm: 1_800_000, turnDeg: 0 },
    });
    const dining = roomPlan("dining", 3_000_000, 4_200_000);
    const dined = furnishRoom(dining.level, dining.room);
    expect(kinds(dined.placed)).toEqual(["crockery_unit", "table"]);
    expectSound(dining.level, dining.room, dined.placed);
    // A room that is deeper than wide: the table is turned to lie along it.
    expect(piece(dined.placed, "table").floor?.turnDeg).toBe(90);
  });

  it("moves a free piece off the middle when something stands there, and leaves it out when no spot is free", () => {
    const { level, room } = roomPlan("other", 3_000_000, 3_000_000);
    const table = { kind: "table", where: "floor", widthUm: 900_000, depthUm: 900_000 } as const;
    const two = furnishRoom(level, room, [table, table]);
    expect(two.left).toEqual([]);
    expect(two.placed[0]?.floor).toEqual({ xUm: 1_500_000, yUm: 1_500_000, turnDeg: 0 });
    expect(two.placed[1]?.floor).not.toEqual(two.placed[0]?.floor);
    expectSound(level, room, two.placed);
    const huge = { kind: "table", where: "floor", widthUm: 2_900_000, depthUm: 2_900_000 } as const;
    expect(furnishRoom(level, room, [huge, huge]).left).toEqual(["table"]);
  });

  it("leaves a toilet, a balcony and a passage empty, and takes other pieces than the usual ones", () => {
    for (const type of ["toilet", "balcony", "passage", "ots", "other"] as const) {
      const { level, room } = roomPlan(type, 2_000_000, 2_000_000);
      expect(furnishRoom(level, room)).toEqual({ placed: [], left: [] });
    }
    const { level, room } = roomPlan("other", 3_000_000, 3_000_000);
    const own = furnishRoom(level, room, [{ kind: "shoe_rack", where: "wall", widthUm: 900_000 }]);
    expect(own.placed).toMatchObject([{ kind: "shoe_rack", widthUm: 900_000, depthUm: 350_000 }]);
    // A piece that hangs over something that is not there is left out.
    expect(furnishRoom(level, room, [{ kind: "loft", where: "above", over: "wardrobe" }]).left).toEqual([
      "loft",
    ]);
  });

  it("has a list for every kind of room, and furnishes the reference plan without a fault", () => {
    const plan = planFromRoomList(
      REFERENCE_ROOMS.map((r) => {
        const size = parseStatedDimensions(r.stated);
        if (!size) throw new Error(`The stated size of ${r.name} does not read: ${r.stated}`);
        return { name: r.name, type: r.type, widthUm: size.widthUm, lengthUm: size.heightUm };
      }),
      { id: ID },
    );
    const level = plan.levels[0];
    if (!level) throw new Error("the reference plan has no level");
    let pieces = 0;
    for (const room of level.rooms) {
      expect(ROOM_STARTERS[room.type], room.type).toBeDefined();
      const { placed } = furnishRoom(level, room);
      pieces += placed.length;
      expectSound(
        level,
        room,
        placed,
        ROOM_STARTERS[room.type].filter((p) => p.where === "above").map((p) => p.kind),
      );
    }
    expect(pieces).toBeGreaterThan(5);
  });
});
