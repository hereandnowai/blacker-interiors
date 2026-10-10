import { describe, expect, it } from "vitest";
import {
  addOpening,
  addRoom,
  areaIn,
  boxOf,
  calibratePlan,
  changeOpening,
  changeRoom,
  drawingOf,
  levelProblems,
  moveRoom,
  nextId,
  planFromRoomList,
  readFloorPlan,
  rectangle,
  removeOpening,
  removeRoom,
  rescale,
  roomAreaUm2,
  setBox,
  wallIdOf,
  wallsFromRooms,
  wallsOfRoom,
  type FloorPlan,
  type Level,
} from "../src/index.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
const blank = (): FloorPlan => ({
  schemaVersion: 1,
  id: ID,
  units: "um",
  source: { kind: "manual" },
  scale: { status: "uncalibrated" },
  levels: [{ walls: [], rooms: [], openings: [], fixtures: [] }],
  verification: { status: "draft" },
});
const levelOf = (plan: FloorPlan): Level =>
  plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] };
/** A plan with a 4 x 3 m bedroom and a 2 x 3 m bath beside it, 15 cm apart, with walls. */
const twoRooms = (): FloorPlan => {
  const a = addRoom(blank(), {
    name: "Bedroom",
    type: "bedroom",
    polygon: rectangle(150_000, 150_000, 4_000_000, 3_000_000),
  });
  const b = addRoom(a.plan, {
    name: "Bath",
    type: "toilet",
    polygon: rectangle(4_300_000, 150_000, 2_000_000, 3_000_000),
  });
  return wallsFromRooms(b.plan);
};

describe("ids", () => {
  it("take the first number that is free", () => {
    expect(nextId("r", [])).toBe("r1");
    expect(nextId("r", ["r1", "r2", "r4"])).toBe("r3");
    expect(nextId("o", ["r1"])).toBe("o1");
    expect(wallIdOf("r2", 3)).toBe("r2.3");
  });
});

describe("rooms that are drawn", () => {
  it("are added with a tidy outline, changed, moved and taken away, without touching the plan before", () => {
    const start = blank();
    // Drawn anticlockwise, from the bottom right.
    const added = addRoom(start, {
      name: "Bedroom",
      type: "bedroom",
      polygon: [
        { x: 4_000_000, y: 3_000_000 },
        { x: 4_000_000, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 3_000_000 },
      ],
    });
    expect(added.id).toBe("r1");
    expect(levelOf(start).rooms).toEqual([]);
    expect(levelOf(added.plan).rooms).toEqual([
      {
        id: "r1",
        name: "Bedroom",
        type: "bedroom",
        polygon: rectangle(0, 0, 4_000_000, 3_000_000),
        provenance: { by: "manual" },
      },
    ]);
    const second = addRoom(added.plan, {
      name: "Bath",
      type: "toilet",
      polygon: rectangle(5_000_000, 0, 1_000_000, 1_000_000),
    });
    expect(second.id).toBe("r2");
    const renamed = changeRoom(second.plan, "r2", { name: "Toilet", type: "utility" });
    expect(levelOf(renamed).rooms[1]).toMatchObject({
      name: "Toilet",
      type: "utility",
      polygon: rectangle(5_000_000, 0, 1_000_000, 1_000_000),
    });
    expect(levelOf(second.plan).rooms[1]?.name).toBe("Bath");
    const moved = moveRoom(renamed, "r1", 250_000, -100_000);
    expect(levelOf(moved).rooms[0]?.polygon).toEqual(rectangle(250_000, -100_000, 4_000_000, 3_000_000));
    expect(moveRoom(renamed, "nobody", 1, 1)).toBe(renamed);
    expect(levelOf(changeRoom(renamed, "nobody", { name: "x" })).rooms.map((r) => r.name)).toEqual([
      "Bedroom",
      "Toilet",
    ]);
    expect(levelOf(removeRoom(moved, "r1")).rooms.map((r) => r.id)).toEqual(["r2"]);
    // The id that became free is given out again.
    expect(
      addRoom(removeRoom(moved, "r1"), {
        name: "Hall",
        type: "living",
        polygon: rectangle(0, 0, 10_000, 10_000),
      }).id,
    ).toBe("r1");
  });

  it("are boxes when they are upright rectangles, and can be set as boxes", () => {
    const { plan } = addRoom(blank(), {
      name: "Bedroom",
      type: "bedroom",
      polygon: rectangle(100, 200, 4_000_000, 3_000_000),
    });
    const room = levelOf(plan).rooms[0] ?? { polygon: [] };
    expect(boxOf(room)).toEqual({ x: 100, y: 200, widthUm: 4_000_000, lengthUm: 3_000_000 });
    expect(boxOf({ polygon: [...room.polygon].reverse() })).toEqual({
      x: 100,
      y: 200,
      widthUm: 4_000_000,
      lengthUm: 3_000_000,
    });
    expect(
      boxOf({
        polygon: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 0, y: 10 },
        ],
      }),
    ).toBeNull();
    expect(
      boxOf({
        polygon: [
          { x: 0, y: 0 },
          { x: 10, y: 1 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
      }),
    ).toBeNull();
    expect(boxOf({ polygon: [] })).toBeNull();
    const wider = setBox(plan, "r1", { x: 0, y: 0, widthUm: 3_048_000, lengthUm: 3_657_600 });
    expect(areaIn(roomAreaUm2(levelOf(wider).rooms[0] ?? { polygon: [] }), "sqft")).toBe("120.00");
  });
});

describe("walls that follow the rooms", () => {
  it("stand along every side, half a thickness outside, closing the corners, under ids that say whose they are", () => {
    const plan = twoRooms();
    const level = levelOf(plan);
    expect(level.walls.map((w) => [w.id, w.start, w.end])).toEqual([
      ["r1.0", { x: 0, y: 75_000 }, { x: 4_300_000, y: 75_000 }],
      ["r1.1", { x: 4_225_000, y: 0 }, { x: 4_225_000, y: 3_300_000 }],
      ["r1.2", { x: 4_300_000, y: 3_225_000 }, { x: 0, y: 3_225_000 }],
      ["r1.3", { x: 75_000, y: 3_300_000 }, { x: 75_000, y: 0 }],
      ["r2.0", { x: 4_150_000, y: 75_000 }, { x: 6_450_000, y: 75_000 }],
      ["r2.1", { x: 6_375_000, y: 0 }, { x: 6_375_000, y: 3_300_000 }],
      ["r2.2", { x: 6_450_000, y: 3_225_000 }, { x: 4_150_000, y: 3_225_000 }],
      ["r2.3", { x: 4_225_000, y: 3_300_000 }, { x: 4_225_000, y: 0 }],
    ]);
    expect(levelProblems(level)).toEqual([]);
    expect(readFloorPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
    // Each room finds its own four walls (and the neighbour's wall that stands on the same line).
    const mine = wallsOfRoom(
      level,
      level.rooms[0] ?? { id: "", name: "", type: "other", polygon: [], provenance: { by: "manual" } },
    );
    expect(mine.filter((w) => w.wall.id.startsWith("r1.")).map((w) => w.edge)).toEqual([0, 1, 2, 3]);
    // A thinner wall when asked.
    expect(levelOf(wallsFromRooms(plan, 100_000)).walls[0]).toMatchObject({
      start: { x: 50_000, y: 100_000 },
      thicknessUm: 100_000,
    });
  });

  it("keep a door in its wall while the room moves, and lose it when the wall goes or gets too short", () => {
    const withDoor = addOpening(twoRooms(), {
      wallId: "r1.3",
      kind: "door",
      offsetUm: 1_000_000,
      widthUm: 900_000,
    });
    expect(withDoor.id).toBe("o1");
    const moved = wallsFromRooms(moveRoom(withDoor.plan, "r1", 0, 500_000));
    expect(levelOf(moved).openings).toEqual([
      {
        id: "o1",
        wallId: "r1.3",
        kind: "door",
        offsetUm: 1_000_000,
        widthUm: 900_000,
        provenance: { by: "manual" },
      },
    ]);
    expect(levelOf(moved).walls.find((w) => w.id === "r1.3")).toMatchObject({
      start: { x: 75_000, y: 3_800_000 },
    });
    // The room is made so short that the door no longer fits in that wall.
    const short = wallsFromRooms(
      setBox(withDoor.plan, "r1", { x: 150_000, y: 150_000, widthUm: 4_000_000, lengthUm: 1_000_000 }),
    );
    expect(levelOf(short).openings).toEqual([]);
    // The room is taken away: its walls and its door go with it, the other room's stay.
    const gone = removeRoom(withDoor.plan, "r1");
    expect(levelOf(gone).walls.map((w) => w.id)).toEqual(["r2.0", "r2.1", "r2.2", "r2.3"]);
    expect(levelOf(gone).openings).toEqual([]);
    // A door in a wall that no room has is taken away when the walls are made again.
    const stray = addOpening(twoRooms(), { wallId: "w9", kind: "door", offsetUm: 0, widthUm: 900_000 });
    expect(levelOf(wallsFromRooms(stray.plan)).openings).toEqual([]);
  });

  it("turn a plan that was typed as a list into one that is drawn", () => {
    const typed = planFromRoomList(
      [{ name: "Bedroom", type: "bedroom", widthUm: 4_000_000, lengthUm: 3_000_000 }],
      { id: ID },
    );
    const drawn = wallsFromRooms(typed);
    expect(drawn.source.kind).toBe("manual");
    expect(levelOf(drawn).walls.map((w) => w.id)).toEqual(["r1.0", "r1.1", "r1.2", "r1.3"]);
    expect(typed.source.kind).toBe("form");
    // A side of no length gets no wall.
    const odd = changeRoom(drawn, "r1", {
      polygon: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 10_000, y: 0 },
      ],
    });
    expect(levelOf(wallsFromRooms(odd)).walls.length).toBeLessThan(3);
  });
});

describe("openings", () => {
  it("are added, changed and taken away", () => {
    const first = addOpening(twoRooms(), {
      wallId: "r1.0",
      kind: "window",
      offsetUm: 2_000_000,
      widthUm: 1_200_000,
    });
    const second = addOpening(first.plan, {
      wallId: "r1.3",
      kind: "door",
      offsetUm: 300_000,
      widthUm: 900_000,
    });
    expect([first.id, second.id]).toEqual(["o1", "o2"]);
    const changed = changeOpening(second.plan, "o2", { kind: "sliding", widthUm: 1_500_000 });
    expect(levelOf(changed).openings[1]).toMatchObject({
      id: "o2",
      wallId: "r1.3",
      kind: "sliding",
      offsetUm: 300_000,
      widthUm: 1_500_000,
    });
    expect(levelOf(second.plan).openings[1]?.kind).toBe("door");
    expect(levelOf(removeOpening(changed, "o1")).openings.map((o) => o.id)).toEqual(["o2"]);
    expect(levelProblems(levelOf(changed))).toEqual([]);
  });
});

describe("the scale of a plan that was traced", () => {
  it("is set from one known measurement: everything grows or shrinks to fit", () => {
    // Traced at a guess; the bedroom's top side, drawn 4 m long, is really 10 feet.
    const withDoor = addOpening(twoRooms(), {
      wallId: "r1.3",
      kind: "door",
      offsetUm: 1_000_000,
      widthUm: 900_000,
    });
    const traced: FloorPlan = { ...withDoor.plan, scale: { status: "uncalibrated", umPerPixel: 10_000 } };
    const done = calibratePlan(traced, { x: 150_000, y: 150_000 }, { x: 4_150_000, y: 150_000 }, 3_048_000);
    const level = levelOf(done);
    expect(done.scale).toEqual({
      status: "calibrated",
      umPerPixel: 7_620,
      calibratedFrom: { pixelLength: 400, realLengthUm: 3_048_000 },
    });
    expect(boxOf(level.rooms[0] ?? { polygon: [] })).toEqual({
      x: 114_300,
      y: 114_300,
      widthUm: 3_048_000,
      lengthUm: 2_286_000,
    });
    expect(level.openings[0]).toMatchObject({ offsetUm: 762_000, widthUm: 685_800 });
    // The walls keep their real thickness; made again, they stand around the smaller rooms.
    expect(level.walls[0]?.thicknessUm).toBe(150_000);
    expect(levelProblems(levelOf(wallsFromRooms(done)))).toEqual([]);
    // A plan without a picture has no pixels to speak of.
    expect(calibratePlan(twoRooms(), { x: 0, y: 0 }, { x: 0, y: 2_000_000 }, 1_000_000).scale).toEqual({
      status: "calibrated",
    });
    expect(levelOf(rescale(twoRooms(), 2)).rooms[1]?.polygon[0]).toEqual({ x: 8_600_000, y: 300_000 });
    // A fixture is scaled with the rest, and an opening never gets narrower than a millimetre.
    const tiny = rescale(
      {
        ...withDoor.plan,
        levels: [
          {
            ...levelOf(withDoor.plan),
            fixtures: [
              {
                id: "f1",
                type: "wc",
                polygon: rectangle(1_000_000, 1_000_000, 400_000, 600_000),
                provenance: { by: "manual" },
              },
            ],
          },
        ],
      },
      0.001,
    );
    expect(levelOf(tiny).fixtures[0]?.polygon[0]).toEqual({ x: 1_000, y: 1_000 });
    expect(levelOf(tiny).openings[0]?.widthUm).toBe(1_000);
  });

  it("needs two different points, a whole length above nothing, and a factor above nothing", () => {
    const plan = twoRooms();
    expect(() => calibratePlan(plan, { x: 5, y: 5 }, { x: 5, y: 5 }, 1_000)).toThrow(RangeError);
    expect(() => calibratePlan(plan, { x: 0, y: 0 }, { x: 10, y: 0 }, 0)).toThrow(RangeError);
    expect(() => calibratePlan(plan, { x: 0, y: 0 }, { x: 10, y: 0 }, 1.5)).toThrow(RangeError);
    for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => rescale(plan, factor), String(factor)).toThrow(RangeError);
  });
});

describe("a plan as lines to draw", () => {
  it("gives the rooms, the walls and the gaps of doors and windows in millimetres, in a box with a margin", () => {
    const withDoor = addOpening(twoRooms(), {
      wallId: "r1.0",
      kind: "door",
      offsetUm: 1_000_000,
      widthUm: 900_000,
    });
    const stray = addOpening(withDoor.plan, {
      wallId: "nowhere",
      kind: "window",
      offsetUm: 0,
      widthUm: 900_000,
    });
    const drawing = drawingOf(stray.plan);
    expect(drawing?.box).toEqual({ x: -200, y: -200, width: 6850, height: 3700 });
    expect(drawing?.rooms[0]).toEqual({
      id: "r1",
      name: "Bedroom",
      points: [
        [150, 150],
        [4150, 150],
        [4150, 3150],
        [150, 3150],
      ],
      middle: [2150, 1650],
      width: 4000,
    });
    expect(drawing?.walls).toHaveLength(8);
    expect(drawing?.walls[0]).toEqual({ x1: 0, y1: 75, x2: 4300, y2: 75, thickness: 150 });
    // The door is a stretch of its wall; an opening in no wall is not drawn.
    expect(drawing?.gaps).toEqual([{ x1: 1000, y1: 75, x2: 1900, y2: 75, thickness: 150 }]);
    expect(drawingOf(blank())).toBeNull();
  });
});
