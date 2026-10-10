import { describe, expect, it } from "vitest";
import {
  floorProblems,
  placeOnFloor,
  placeOnWall,
  placementProblems,
  planFromRoomList,
  rectangle,
  snapToWall,
  type Level,
  type Opening,
  type Placement,
  type Room,
} from "../src/index.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const manual = { by: "manual" } as const;
const first = (rooms: readonly Room[]): Room => {
  const room = rooms[0];
  if (!room) throw new Error("the floor has no room");
  return room;
};
/** A room so wide and deep: walls w1 top, w2 bottom, w3 left, w4 right; its inside starts at 150 mm. */
const roomPlan = (widthUm = 4_000_000, lengthUm = 3_000_000): { level: Level; room: Room } => {
  const plan = planFromRoomList([{ name: "Bedroom", type: "bedroom", widthUm, lengthUm }], { id: ID });
  const level = plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] };
  return { level, room: first(level.rooms) };
};
const opening = (
  id: string,
  wallId: string,
  offsetUm: number,
  widthUm: number,
  kind: Opening["kind"] = "door",
): Opening => ({
  id,
  wallId,
  kind,
  offsetUm,
  widthUm,
  provenance: manual,
});
/** A wardrobe: 1.2 m wide, 0.6 m deep. */
const wardrobe = { widthUm: 1_200_000, depthUm: 600_000 };
const placed = (p: Placement | null): Placement => {
  if (!p) throw new Error("nothing to stand against");
  return p;
};

describe("putting a module against a wall", () => {
  it("stands it flush against the nearest wall, centred on where it was dropped", () => {
    const { level, room } = roomPlan();
    expect(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wardrobe)).toEqual({
      wallId: "w1",
      offsetUm: 1_400_000,
      polygon: [
        { x: 1_400_000, y: 150_000 },
        { x: 2_600_000, y: 150_000 },
        { x: 2_600_000, y: 750_000 },
        { x: 1_400_000, y: 750_000 },
      ],
      angleDeg: 0,
    });
    // Near the right wall: it turns with the wall and stands off it into the room.
    expect(snapToWall(level, room, { x: 4_000_000, y: 1_650_000 }, wardrobe)).toEqual({
      wallId: "w4",
      offsetUm: 1_050_000,
      polygon: [
        { x: 4_150_000, y: 1_050_000 },
        { x: 4_150_000, y: 2_250_000 },
        { x: 3_550_000, y: 2_250_000 },
        { x: 3_550_000, y: 1_050_000 },
      ],
      angleDeg: 90,
    });
    expect(placed(snapToWall(level, room, { x: 2_000_000, y: 3_000_000 }, wardrobe)).polygon[2]).toEqual({
      x: 2_600_000,
      y: 2_550_000,
    });
  });

  it("never goes past the end of the wall that faces the room", () => {
    const { level, room } = roomPlan();
    expect(placed(snapToWall(level, room, { x: 200_000, y: 200_000 }, wardrobe))).toMatchObject({
      wallId: "w1",
      offsetUm: 150_000,
    });
    expect(placed(snapToWall(level, room, { x: 4_100_000, y: 160_000 }, wardrobe))).toMatchObject({
      wallId: "w1",
      offsetUm: 2_950_000,
    });
    // Dropped outside the room, it still goes to the nearest wall.
    expect(placed(snapToWall(level, room, { x: -500_000, y: 1_000_000 }, wardrobe)).wallId).toBe("w3");
  });

  it("has nowhere to stand in a room without walls", () => {
    const { level, room } = roomPlan();
    expect(snapToWall({ ...level, walls: [] }, room, { x: 0, y: 0 }, wardrobe)).toBeNull();
  });

  it("stands against a slanted wall, turned with it, and inside the room", () => {
    const level: Level = {
      walls: [
        {
          id: "hyp",
          start: { x: 3_000_000, y: 0 },
          end: { x: 0, y: 3_000_000 },
          thicknessUm: 100_000,
          kind: "internal",
          provenance: manual,
        },
      ],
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
    const room = first(level.rooms);
    const small = { widthUm: 1_000_000, depthUm: 500_000 };
    const at = placed(snapToWall(level, room, { x: 1_400_000, y: 1_400_000 }, small));
    expect(at.wallId).toBe("hyp");
    expect(at.angleDeg).toBe(135);
    expect(at.offsetUm).toBe(1_621_320);
    expect(at.polygon.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
    expect(placementProblems(level, room, at, small)).toEqual([]);
  });
});

describe("what is wrong with where a module stands", () => {
  it("is nothing when it fits, with free floor in front of it", () => {
    const { level, room } = roomPlan();
    const at = placed(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wardrobe));
    expect(placementProblems(level, room, at, wardrobe)).toEqual([]);
    // Another module beside it, sharing an edge, is not in its way.
    expect(
      placementProblems(level, room, at, wardrobe, [
        { polygon: rectangle(2_600_000, 150_000, 600_000, 600_000) },
      ]),
    ).toEqual([]);
  });

  it("says when it is wider than the wall, and then also outside the room", () => {
    const { level, room } = roomPlan();
    const wide = { widthUm: 5_000_000, depthUm: 600_000 };
    const at = placed(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wide));
    expect(at.offsetUm).toBe(150_000);
    expect(placementProblems(level, room, at, wide)).toEqual([
      "wider_than_wall",
      "outside_room",
      "no_clearance",
    ]);
  });

  it("says when it lies over another module, or has one in the floor it needs in front", () => {
    const { level, room } = roomPlan();
    const at = placed(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wardrobe));
    expect(
      placementProblems(level, room, at, wardrobe, [
        { polygon: rectangle(2_000_000, 150_000, 1_000_000, 600_000) },
      ]),
    ).toEqual(["overlaps_module"]);
    expect(
      placementProblems(level, room, at, wardrobe, [
        { polygon: rectangle(1_600_000, 900_000, 800_000, 800_000) },
      ]),
    ).toEqual(["no_clearance"]);
    // With less floor asked for in front, the same neighbour is fine.
    expect(
      placementProblems(
        level,
        room,
        at,
        wardrobe,
        [{ polygon: rectangle(1_600_000, 900_000, 800_000, 800_000) }],
        { frontUm: 100_000 },
      ),
    ).toEqual([]);
  });

  it("says when the room is too shallow to stand in front of it", () => {
    const { level, room } = roomPlan(4_000_000, 1_000_000);
    const at = placed(snapToWall(level, room, { x: 2_000_000, y: 200_000 }, wardrobe));
    expect(placementProblems(level, room, at, wardrobe)).toEqual(["no_clearance"]);
  });

  it("says when it stands where a door swings, in a passage, or against a window", () => {
    const { level, room } = roomPlan();
    const corner = placed(snapToWall(level, room, { x: 200_000, y: 200_000 }, wardrobe));
    const middle = placed(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wardrobe));
    // A door in the left wall, 30 cm from the corner: its swing covers the corner the module stands in.
    const door = { ...level, openings: [opening("d1", "w3", 300_000, 900_000)] };
    expect(placementProblems(door, room, corner, wardrobe)).toEqual(["blocks_opening"]);
    expect(placementProblems(door, room, middle, wardrobe)).toEqual([]);
    // A window in the top wall behind the module; and the same window with the module on another wall.
    const window = { ...level, openings: [opening("o1", "w1", 2_000_000, 1_200_000, "window")] };
    expect(placementProblems(window, room, middle, wardrobe)).toEqual(["blocks_opening"]);
    const opposite = placed(snapToWall(level, room, { x: 2_600_000, y: 3_000_000 }, wardrobe));
    expect(placementProblems(window, room, opposite, wardrobe)).toEqual([]);
    // With more wall asked free in front of a window, what stands opposite is in its way too.
    expect(placementProblems(window, room, opposite, wardrobe, [], { windowUm: 2_500_000 })).toEqual([
      "blocks_opening",
    ]);
    // An arch needs the passage through it; an opening in a wall of another room does not count.
    const arch = {
      ...level,
      openings: [opening("a1", "w3", 150_000, 500_000, "arch"), opening("x1", "elsewhere", 0, 900_000)],
    };
    expect(placementProblems(arch, room, corner, wardrobe)).toEqual(["blocks_opening"]);
    expect(
      placementProblems(
        { ...level, openings: [opening("s1", "w2", 1_000_000, 2_000_000, "sliding")] },
        room,
        middle,
        wardrobe,
      ),
    ).toEqual([]);
  });

  it("says when the wall it names is not a wall of this room", () => {
    const { level, room } = roomPlan();
    const at = placed(snapToWall(level, room, { x: 2_000_000, y: 400_000 }, wardrobe));
    expect(placementProblems(level, room, { ...at, wallId: "elsewhere" }, wardrobe)).toEqual([
      "not_on_a_wall",
    ]);
  });
});

describe("a module where a person says it stands", () => {
  it("is put against the named wall, so far from the room's corner", () => {
    const { level, room } = roomPlan();
    // The top wall starts 150 mm before the room's corner; one metre from the corner is 1.15 m along it.
    expect(placeOnWall(level, room, "w1", 1_000_000, wardrobe)).toEqual({
      wallId: "w1",
      offsetUm: 1_150_000,
      polygon: [
        { x: 1_150_000, y: 150_000 },
        { x: 2_350_000, y: 150_000 },
        { x: 2_350_000, y: 750_000 },
        { x: 1_150_000, y: 750_000 },
      ],
      angleDeg: 0,
    });
    // From the corner means from the corner: below nothing is nothing.
    expect(placeOnWall(level, room, "w1", -50, wardrobe)?.offsetUm).toBe(150_000);
    expect(placeOnWall(level, room, "elsewhere", 0, wardrobe)).toBeNull();
    expect(
      placementProblems(level, room, placed(placeOnWall(level, room, "w1", 1_000_000, wardrobe)), wardrobe),
    ).toEqual([]);
  });

  it("is left where it was put, and what is wrong with that is said", () => {
    const { level, room } = roomPlan();
    // Three and a half metres along a four-metre wall, 1.2 m wide: it runs past the end of the wall.
    const past = placed(placeOnWall(level, room, "w1", 3_500_000, wardrobe));
    expect(placementProblems(level, room, past, wardrobe)).toEqual([
      "wider_than_wall",
      "outside_room",
      "no_clearance",
    ]);
  });
});

describe("a piece that stands free on the floor", () => {
  const sofa = { widthUm: 2_000_000, depthUm: 900_000 };

  it("has its outline about its middle, back first, and turns the way a clock does on the plan", () => {
    expect(placeOnFloor({ xUm: 2_000_000, yUm: 1_500_000, turnDeg: 0 }, sofa)).toEqual({
      polygon: [
        { x: 1_000_000, y: 1_050_000 },
        { x: 3_000_000, y: 1_050_000 },
        { x: 3_000_000, y: 1_950_000 },
        { x: 1_000_000, y: 1_950_000 },
      ],
      angleDeg: 0,
    });
    // A quarter turn: its back is now to the right of the plan, and it is as wide down the plan as it was across.
    expect(placeOnFloor({ xUm: 2_000_000, yUm: 1_500_000, turnDeg: 90 }, sofa).polygon).toEqual([
      { x: 2_450_000, y: 500_000 },
      { x: 2_450_000, y: 2_500_000 },
      { x: 1_550_000, y: 2_500_000 },
      { x: 1_550_000, y: 500_000 },
    ]);
  });

  it("is told when it is partly outside its room or lies over something else", () => {
    const { room } = roomPlan();
    const inside = placeOnFloor({ xUm: 2_150_000, yUm: 1_650_000, turnDeg: 0 }, sofa).polygon;
    expect(floorProblems(room, inside)).toEqual([]);
    // Against the room's inside edge it still fits; a hair farther it does not.
    expect(
      floorProblems(room, placeOnFloor({ xUm: 1_150_000, yUm: 600_000, turnDeg: 0 }, sofa).polygon),
    ).toEqual([]);
    expect(
      floorProblems(room, placeOnFloor({ xUm: 1_100_000, yUm: 600_000, turnDeg: 0 }, sofa).polygon),
    ).toEqual(["outside_room"]);
    expect(floorProblems(room, inside, [{ polygon: inside }])).toEqual(["overlaps_module"]);
    const beside = placeOnFloor({ xUm: 2_150_000, yUm: 2_600_000, turnDeg: 0 }, sofa).polygon;
    expect(floorProblems(room, inside, [{ polygon: beside }])).toEqual([]);
  });
});
