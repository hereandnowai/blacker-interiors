import { describe, expect, it } from "vitest";
import {
  addRoom,
  extrudeLevel,
  levelProblems,
  planFromRoomList,
  pointAlong,
  rectangle,
  wallAngleDeg,
  wallLengthUm,
  wallsFromRooms,
  wallsOfRoom,
  type FloorPlan,
  type Level,
  type Opening,
  type Room,
  type Wall,
  type WallBox,
} from "../src/index.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const manual = { by: "manual" } as const;
const first = (rooms: readonly Room[]): Room => {
  const room = rooms[0];
  if (!room) throw new Error("the floor has no room");
  return room;
};
const wall = (id: string, x1: number, y1: number, x2: number, y2: number, thicknessUm = 150_000): Wall => ({
  id,
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  thicknessUm,
  kind: "internal",
  provenance: manual,
});
const opening = (
  id: string,
  wallId: string,
  offsetUm: number,
  widthUm: number,
  o: Partial<Opening> = {},
): Opening => ({
  id,
  wallId,
  kind: "door",
  offsetUm,
  widthUm,
  provenance: manual,
  ...o,
});
/** A 4 x 3 m room: walls w1 top, w2 bottom, w3 left, w4 right. */
const oneRoom = (): Level => {
  const plan = planFromRoomList(
    [{ name: "Bedroom", type: "bedroom", widthUm: 4_000_000, lengthUm: 3_000_000 }],
    {
      id: ID,
    },
  );
  return plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] };
};
const roomOf = (level: Level): Room => first(level.rooms);

describe("a wall", () => {
  it("has a length, a direction, and points along it", () => {
    const w = wall("w", 0, 0, 3_000_000, 4_000_000);
    expect(wallLengthUm(w)).toBe(5_000_000);
    expect(wallAngleDeg(wall("w", 0, 0, 10, 0))).toBe(0);
    expect(wallAngleDeg(wall("w", 0, 0, 0, 10))).toBe(90);
    expect(wallAngleDeg(wall("w", 0, 0, -10, 0))).toBe(180);
    expect(wallAngleDeg(wall("w", 0, 0, 0, -10))).toBe(-90);
    expect(wallAngleDeg(wall("w", 5, 5, 5, 5))).toBe(0);
    expect(pointAlong(w, 2_500_000)).toEqual({ x: 1_500_000, y: 2_000_000 });
    expect(pointAlong(wall("w", 7, 9, 7, 9), 100)).toEqual({ x: 7, y: 9 });
  });
});

describe("what is wrong with a floor", () => {
  it("is nothing for a room with a door and a window in its walls", () => {
    const level = oneRoom();
    level.openings.push(
      opening("d1", "w3", 300_000, 900_000),
      opening("o1", "w1", 2_000_000, 1_200_000, { kind: "window" }),
    );
    expect(levelProblems(level)).toEqual([]);
  });

  it("names an id used twice, a wall without length, a room that is no shape, and openings that do not fit", () => {
    const level = oneRoom();
    level.walls.push(wall("w1", 0, 0, 10, 0), wall("w9", 5, 5, 5, 5));
    level.rooms.push({
      id: "r2",
      name: "Odd",
      type: "other",
      polygon: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 0 },
        { x: 0, y: 4 },
      ],
      provenance: manual,
    });
    level.openings.push(
      opening("d1", "nowhere", 0, 900_000),
      opening("d2", "w3", 3_000_000, 900_000), // past the end of a wall 3.3 m long
      opening("d3", "w2", 1_000_000, 900_000),
      opening("d4", "w2", 1_800_000, 900_000), // over d3
      opening("d5", "w2", 1_900_000, 900_000), // next to d3, over d4
    );
    expect(levelProblems(level)).toEqual([
      { code: "duplicate_id", id: "w1" },
      { code: "wall_no_length", id: "w9" },
      { code: "room_shape", id: "r2", detail: ["crosses_itself"] },
      { code: "opening_unknown_wall", id: "d1" },
      { code: "opening_outside_wall", id: "d2" },
      { code: "openings_overlap", id: "d4", other: "d3" },
      { code: "openings_overlap", id: "d5", other: "d4" },
    ]);
  });
});

describe("the walls of a room", () => {
  it("are found side by side, with the stretch that faces the room and the way in", () => {
    const level = oneRoom();
    const sides = wallsOfRoom(level, roomOf(level));
    expect(sides.map((s) => [s.wall.id, s.edge, s.fromUm, s.toUm, s.inward])).toEqual([
      ["w1", 0, 150_000, 4_150_000, { x: 0, y: 1 }],
      ["w4", 1, 150_000, 3_150_000, { x: -1, y: 0 }],
      ["w2", 2, 150_000, 4_150_000, { x: 0, y: -1 }],
      ["w3", 3, 150_000, 3_150_000, { x: 1, y: 0 }],
    ]);
    // The same when the outline was drawn the other way round.
    const turned = { ...roomOf(level), polygon: [...roomOf(level).polygon].reverse() };
    expect(new Set(wallsOfRoom(level, turned).map((s) => s.wall.id))).toEqual(
      new Set(["w1", "w2", "w3", "w4"]),
    );
  });

  it("leaves out walls that are elsewhere, at an angle, behind the room, or only touch a corner", () => {
    const level = oneRoom();
    level.walls.push(
      wall("far", 0, 1_000_000, 4_300_000, 1_000_000), // across the middle of the room
      wall("slant", 0, 0, 4_300_000, 500_000),
      wall("inside", 150_000, 400_000, 4_150_000, 400_000), // parallel to the top side, 25 cm into the room
      wall("corner", 4_150_000, 75_000, 6_000_000, 75_000), // on the top side's line, starting where it ends
      wall("dot", 9, 9, 9, 9),
    );
    expect(wallsOfRoom(level, roomOf(level)).map((s) => s.wall.id)).toEqual(["w1", "w4", "w2", "w3"]);
    // A room with a side of no length is passed over there.
    const odd = { ...roomOf(level), polygon: [...roomOf(level).polygon, { x: 150_000, y: 3_150_000 }] };
    expect(wallsOfRoom(level, odd).map((s) => s.wall.id)).toEqual(["w1", "w4", "w2", "w3"]);
  });

  it("takes a traced wall whose centre line lies on the room's side", () => {
    const traced: Level = {
      walls: [wall("hyp", 3_000_000, 0, 0, 3_000_000, 100_000)],
      rooms: [
        {
          id: "r1",
          name: "Corner",
          type: "other",
          polygon: [
            { x: 0, y: 0 },
            { x: 3_000_000, y: 0 },
            { x: 0, y: 3_000_000 },
          ],
          provenance: manual,
        },
      ],
      openings: [],
      fixtures: [],
    };
    const [side] = wallsOfRoom(traced, first(traced.rooms));
    expect(side).toMatchObject({ edge: 1, fromUm: 0, toUm: 4_242_641 });
    expect(side?.inward.x).toBeCloseTo(-Math.SQRT1_2, 9);
    expect(side?.inward.y).toBeCloseTo(-Math.SQRT1_2, 9);
  });
});

describe("walls raised into boxes", () => {
  it("stand full height where there is no opening", () => {
    const boxes = extrudeLevel(oneRoom());
    expect(boxes).toHaveLength(4);
    expect(boxes[0]).toEqual({
      wallId: "w1",
      part: "wall",
      centre: { x: 2_150_000, y: 75_000, z: 1_500_000 },
      size: { length: 4_300_000, thickness: 150_000, height: 3_000_000 },
      angleDeg: 0,
    });
    expect(boxes[2]).toMatchObject({ wallId: "w3", centre: { x: 75_000, y: 1_650_000 }, angleDeg: 90 });
  });

  it("are cut around a window (below and above it) and a door (above it)", () => {
    const level = oneRoom();
    level.openings.push(
      opening("o1", "w1", 2_000_000, 1_200_000, { kind: "window" }),
      opening("d1", "w3", 300_000, 900_000),
    );
    const boxes = extrudeLevel(level);
    expect(
      boxes
        .filter((b) => b.wallId === "w1")
        .map((b) => [b.part, b.openingId, b.centre, b.size.length, b.size.height]),
    ).toEqual([
      ["wall", undefined, { x: 1_000_000, y: 75_000, z: 1_500_000 }, 2_000_000, 3_000_000],
      ["below", "o1", { x: 2_600_000, y: 75_000, z: 450_000 }, 1_200_000, 900_000],
      ["above", "o1", { x: 2_600_000, y: 75_000, z: 2_550_000 }, 1_200_000, 900_000],
      ["wall", undefined, { x: 3_750_000, y: 75_000, z: 1_500_000 }, 1_100_000, 3_000_000],
    ]);
    expect(
      boxes.filter((b) => b.wallId === "w3").map((b) => [b.part, b.centre, b.size.length, b.size.height]),
    ).toEqual([
      ["wall", { x: 75_000, y: 150_000, z: 1_500_000 }, 300_000, 3_000_000],
      ["above", { x: 75_000, y: 750_000, z: 2_550_000 }, 900_000, 900_000],
      ["wall", { x: 75_000, y: 2_250_000, z: 1_500_000 }, 2_100_000, 3_000_000],
    ]);
  });

  it("follow the plan's own heights, and the heights that are asked for", () => {
    const level = oneRoom();
    level.openings.push(
      opening("o1", "w1", 0, 1_000_000, { kind: "window", sillUm: 600_000, heightUm: 1_500_000 }),
      opening("a1", "w2", 3_300_000, 1_000_000, { kind: "arch" }), // to the very end of the wall
      opening("s1", "w4", 500_000, 2_000_000, { kind: "sliding", heightUm: 5_000_000 }), // taller than the room
    );
    const boxes = extrudeLevel(level, { wallHeightUm: 2_700_000, doorHeightUm: 2_000_000 });
    expect(
      boxes.filter((b) => b.wallId === "w1").map((b) => [b.part, b.size.length, b.centre.z, b.size.height]),
    ).toEqual([
      ["below", 1_000_000, 300_000, 600_000],
      ["above", 1_000_000, 2_400_000, 600_000],
      ["wall", 3_300_000, 1_350_000, 2_700_000],
    ]);
    expect(boxes.filter((b) => b.wallId === "w2").map((b) => [b.part, b.size.length, b.size.height])).toEqual(
      [
        ["wall", 3_300_000, 2_700_000],
        ["above", 1_000_000, 700_000],
      ],
    );
    // Nothing is left above an opening as tall as the room.
    expect(boxes.filter((b) => b.wallId === "w4").map((b) => b.part)).toEqual(["wall", "wall"]);
    const defaults = extrudeLevel(
      { ...level, openings: [opening("o2", "w1", 0, 1_000_000, { kind: "window" })] },
      { windowSillUm: 1_000_000, windowHeightUm: 1_000_000 },
    );
    expect(defaults.filter((b) => b.wallId === "w1").map((b) => [b.part, b.size.height])).toEqual([
      ["below", 1_000_000],
      ["above", 1_000_000],
      ["wall", 3_000_000],
    ]);
  });

  it("leave out what cannot be raised: a wall without length, an opening past its wall or over another", () => {
    const level = oneRoom();
    level.walls.push(wall("dot", 5, 5, 5, 5));
    level.openings.push(
      opening("d1", "w2", 1_000_000, 900_000),
      opening("d2", "w2", 1_500_000, 900_000), // over d1
      opening("d3", "w2", 4_000_000, 900_000), // past the end
      opening("d4", "elsewhere", 0, 900_000),
    );
    const boxes = extrudeLevel(level);
    expect(boxes.some((b) => b.wallId === "dot")).toBe(false);
    expect(boxes.filter((b) => b.wallId === "w2").map((b) => [b.part, b.openingId, b.size.length])).toEqual([
      ["wall", undefined, 1_000_000],
      ["above", "d1", 900_000],
      ["wall", undefined, 2_400_000],
    ]);
  });
});

describe("two rooms that are drawn each with their own walls, side by side", () => {
  const ID = "6c1d8f1f-9e2b-4d4c-8f3a-2b3c4d5e6f70";
  const blank: FloorPlan = {
    schemaVersion: 1,
    id: ID,
    units: "um",
    source: { kind: "manual" },
    scale: { status: "calibrated" },
    levels: [{ walls: [], rooms: [], openings: [], fixtures: [] }],
    verification: { status: "draft" },
  };
  /** A bedroom 4.2 m by 3.6 m, and a bath of 1.5 m by 2.4 m to its right, a wall's thickness apart. */
  const pair = (): Level => {
    const bedroom = addRoom(blank, {
      name: "Bedroom",
      type: "bedroom",
      polygon: rectangle(150_000, 150_000, 4_200_000, 3_600_000),
    });
    const both = addRoom(bedroom.plan, {
      name: "Bath",
      type: "toilet",
      polygon: rectangle(4_500_000, 150_000, 1_500_000, 2_400_000),
    });
    const level = wallsFromRooms(both.plan).levels[0];
    if (!level) throw new Error("no floor");
    return level;
  };
  const door = (wallId: string, offsetUm: number): Opening => ({
    id: "o1",
    wallId,
    kind: "door",
    offsetUm,
    widthUm: 800_000,
    provenance: { by: "manual" },
  });
  const lengthOf = (boxes: WallBox[], wallId: string): number =>
    boxes.filter((b) => b.wallId === wallId && b.part === "wall").reduce((sum, b) => sum + b.size.length, 0);

  it("raise the wall they share once: the bath's own left wall adds nothing to the bedroom's right wall", () => {
    const boxes = extrudeLevel(pair());
    // Eight walls were drawn; seven are raised.
    expect(new Set(boxes.map((b) => b.wallId)).size).toBe(7);
    expect(boxes.some((b) => b.wallId === "r2.3")).toBe(false);
    expect(boxes.filter((b) => b.wallId === "r1.1")).toHaveLength(1);
    // No two boxes stand in the same place.
    const places = boxes.map((b) => `${String(b.centre.x)}:${String(b.centre.y)}:${String(b.centre.z)}`);
    expect(new Set(places).size).toBe(places.length);
  });

  it("let a door in either wall open the stretch they share", () => {
    const level = pair();
    // The door is on the bath's wall, which runs up the plan while the bedroom's runs down it.
    const bath = level.walls.find((w) => w.id === "r2.3");
    const bed = level.walls.find((w) => w.id === "r1.1");
    if (!bath || !bed) throw new Error("no shared walls");
    const boxes = extrudeLevel({ ...level, openings: [door("r2.3", 400_000)] });
    const shared = boxes.filter((b) => b.wallId === "r1.1");
    // The bedroom's wall is cut in two, with what is left of it above the door.
    expect(shared.map((b) => b.part)).toEqual(["wall", "above", "wall"]);
    expect(shared[1]).toMatchObject({ openingId: "o1", size: { length: 800_000, height: 900_000 } });
    // The door is where it was drawn: 400 mm from the bath wall's start, which is the bath's lower corner.
    const low = Math.max(bath.start.y, bath.end.y);
    expect(shared[1]?.centre.y).toBe(low - 400_000 - 400_000);
    expect(boxes.some((b) => b.wallId === "r2.3")).toBe(false);
    // The same door drawn on the bedroom's wall gives the same opening.
    const other = extrudeLevel({
      ...level,
      openings: [
        door("r1.1", shared[1] ? shared[1].centre.y - 400_000 - Math.min(bed.start.y, bed.end.y) : 0),
      ],
    });
    expect(other.filter((b) => b.wallId === "r1.1").map((b) => [b.part, b.centre.y, b.size.length])).toEqual(
      shared.map((b) => [b.part, b.centre.y, b.size.length]),
    );
  });

  it("raise of a wall that only partly lies on another the part that is its own", () => {
    const level = pair();
    // The bath is moved down the plan: its left wall now reaches below the bedroom's right wall.
    const walls = level.walls.map((w) =>
      w.id === "r2.3"
        ? { ...w, start: { ...w.start, y: w.start.y + 2_000_000 }, end: { ...w.end, y: w.end.y + 2_000_000 } }
        : w,
    );
    const boxes = extrudeLevel({ ...level, walls });
    const bed = walls.find((w) => w.id === "r1.1");
    const bath = walls.find((w) => w.id === "r2.3");
    if (!bed || !bath) throw new Error("no shared walls");
    const bedEnd = Math.max(bed.start.y, bed.end.y);
    const bathEnd = Math.max(bath.start.y, bath.end.y);
    expect(lengthOf(boxes, "r2.3")).toBe(bathEnd - bedEnd);
    expect(lengthOf(boxes, "r1.1")).toBe(Math.abs(bed.end.y - bed.start.y));
    // Walls that are not as thick as each other, or a hair apart, are two walls.
    const thinner = level.walls.map((w) => (w.id === "r2.3" ? { ...w, thicknessUm: 100_000 } : w));
    expect(extrudeLevel({ ...level, walls: thinner }).some((b) => b.wallId === "r2.3")).toBe(true);
  });
});
