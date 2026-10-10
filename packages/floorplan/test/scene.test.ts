import { describe, expect, it } from "vitest";
import {
  contains,
  extrudeLevel,
  partsOf,
  planFromRoomList,
  sceneOf,
  SHAPE_KINDS,
  SHAPE_USUAL,
  wallFacing,
  wallsOfRoom,
  type FloorPlan,
  type Opening,
  type SceneLine,
} from "../src/index.js";

const ID = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
/** A bedroom 4 m wide and 3 m deep, its inside starting 150 mm from the plan's corner, with a door in its bottom wall. */
const plan = (): FloorPlan => {
  const made = planFromRoomList(
    [{ name: "Bedroom", type: "bedroom", widthUm: 4_000_000, lengthUm: 3_000_000 }],
    {
      id: ID,
    },
  );
  const level = made.levels[0];
  if (!level) throw new Error("no floor");
  const bottom = wallsOfRoom(level, level.rooms[0] ?? never()).find((side) => side.inward.y < -0.5);
  const door: Opening = {
    id: "o1",
    wallId: bottom?.wall.id ?? "",
    kind: "door",
    offsetUm: (bottom?.fromUm ?? 0) + 500_000,
    widthUm: 900_000,
    provenance: { by: "manual" },
  };
  return { ...made, levels: [{ ...level, openings: [door] }] };
};
function never(): never {
  throw new Error("the floor has no room");
}
/** The wall of the bedroom on a side of the drawing. */
const wallOn = (of: FloorPlan, side: "top" | "right" | "bottom" | "left"): string => {
  const level = of.levels[0] ?? never();
  const found = wallsOfRoom(level, level.rooms[0] ?? never()).find((s) =>
    side === "top"
      ? s.inward.y > 0.5
      : side === "bottom"
        ? s.inward.y < -0.5
        : side === "left"
          ? s.inward.x > 0.5
          : s.inward.x < -0.5,
  );
  return found?.wall.id ?? never();
};
const line = (of: FloorPlan, over: Partial<SceneLine> = {}): SceneLine => ({
  key: "r1.1",
  roomId: of.levels[0]?.rooms[0]?.id ?? "",
  wallId: wallOn(of, "top"),
  fromCornerUm: 300_000,
  widthUm: 1_200_000,
  depthUm: 600_000,
  heightUm: 2_100_000,
  floorUm: null,
  kind: "wardrobe",
  finish: "#b8693d",
  ...over,
});

describe("the parts of a module", () => {
  it("fill the module's size for every kind: nothing has no size, nothing sticks out but what should", () => {
    for (const kind of SHAPE_KINDS) {
      for (const w of [300_000, 450_000, 1_200_000, 2_133_600, 3_000_000]) {
        const usual = SHAPE_USUAL[kind];
        const size = { w, d: usual.depthUm, h: usual.heightUm };
        const parts = partsOf(kind, size);
        expect(parts.length, kind).toBeGreaterThan(0);
        for (const part of parts) {
          const what = `${kind} ${String(w)} ${part.role}`;
          for (const side of [part.w, part.d, part.h]) expect(side, what).toBeGreaterThan(0);
          for (const whole of [part.x, part.y, part.z, part.w, part.d, part.h])
            expect(Number.isInteger(whole), what).toBe(true);
          expect(part.x, what).toBeGreaterThanOrEqual(0);
          expect(part.x + part.w, what).toBeLessThanOrEqual(size.w);
          expect(part.y, what).toBeGreaterThanOrEqual(0);
          // A countertop overhangs its doors by 20 mm; a handle stands 12 mm proud of its door.
          const proud = part.role === "countertop" ? 20_000 : part.role === "handle" ? 12_000 : 0;
          expect(part.y + part.d, what).toBeLessThanOrEqual(size.d + proud);
          expect(part.z, what).toBeGreaterThanOrEqual(0);
          // A cot's headboard rises above the bed.
          expect(part.z + part.h, what).toBeLessThanOrEqual(
            size.h + (part.role === "headboard" ? 450_000 : 0),
          );
        }
      }
    }
  });

  it("builds a wardrobe from a skirting, a carcass, doors of about half a metre and a handle on each", () => {
    const parts = partsOf("wardrobe", { w: 2_133_600, d: 600_000, h: 2_100_000 });
    expect(parts.map((part) => part.role)).toEqual([
      "skirting",
      "carcass",
      ...Array.from({ length: 4 }, () => ["shutter", "handle"]).flat(),
    ]);
    const doors = parts.filter((part) => part.role === "shutter");
    // Four doors across seven feet, a hair's gap after each: together they are the width.
    expect(doors.reduce((sum, door) => sum + door.w + 3_000, 0)).toBe(2_133_600);
    for (const door of doors) expect(door).toMatchObject({ y: 582_000, d: 18_000, z: 100_000, h: 2_000_000 });
    // Doors open in pairs: the handles of a pair are at the edge where the two meet.
    const [first, second] = parts.filter((part) => part.role === "handle");
    expect((second?.x ?? 0) - (first?.x ?? 0)).toBeLessThan(120_000);
    expect(first).toMatchObject({ y: 600_000, w: 12_000, h: 160_000 });
    expect(parts[0]).toMatchObject({ role: "skirting", h: 100_000 });
  });

  it("puts a countertop on a base unit, a top on two sides for a table, and a mattress and a headboard on a cot", () => {
    const base = partsOf("base_unit", { w: 900_000, d: 600_000, h: 850_000 });
    expect(base.at(-1)).toEqual({
      role: "countertop",
      x: 0,
      y: 0,
      z: 810_000,
      w: 900_000,
      d: 620_000,
      h: 40_000,
    });
    expect(base.filter((part) => part.role === "shutter")).toHaveLength(2);
    const table = partsOf("study_table", { w: 1_200_000, d: 600_000, h: 750_000 });
    expect(table.map((part) => part.role)).toEqual(["side", "side", "carcass", "top"]);
    expect(table.at(-1)).toMatchObject({ z: 725_000, h: 25_000, w: 1_200_000, d: 600_000 });
    const cot = partsOf("cot", { w: 1_520_000, d: 1_980_000, h: 450_000 });
    expect(cot.map((part) => part.role)).toEqual(["headboard", "carcass", "mattress"]);
    expect(cot[0]).toMatchObject({ y: 0, d: 50_000, h: 900_000 });
    // A loft has doors and no handles; a wall unit has its handles at the foot of its doors.
    expect(partsOf("loft", { w: 1_000_000, d: 600_000, h: 600_000 }).map((part) => part.role)).toEqual([
      "carcass",
      "shutter",
      "shutter",
    ]);
    const handle = partsOf("wall_unit", { w: 500_000, d: 350_000, h: 700_000 }).find(
      (part) => part.role === "handle",
    );
    expect(handle).toMatchObject({ z: 60_000, h: 12_000, w: 160_000 });
  });

  it("builds what stands free on the floor: a sofa, a table, a chair and a rug", () => {
    const sofa = partsOf("sofa", { w: 2_100_000, d: 900_000, h: 800_000 });
    // A base, a back, an arm at each end, and three seat cushions between the arms.
    expect(sofa.map((part) => part.role)).toEqual([
      "carcass",
      "carcass",
      "side",
      "side",
      "cushion",
      "cushion",
      "cushion",
    ]);
    expect(sofa[1]).toMatchObject({ y: 0, d: 200_000, z: 300_000, h: 500_000 });
    const cushions = sofa.filter((part) => part.role === "cushion");
    expect(cushions.reduce((sum, cushion) => sum + cushion.w + 3_000, 0)).toBe(2_100_000 - 300_000);
    expect(cushions[0]).toMatchObject({ x: 150_000, y: 200_000, z: 300_000, h: 120_000 });
    const table = partsOf("table", { w: 1_500_000, d: 900_000, h: 750_000 });
    expect(table.map((part) => part.role)).toEqual(["leg", "leg", "leg", "leg", "top"]);
    expect(table.at(-1)).toEqual({
      role: "top",
      x: 0,
      y: 0,
      z: 720_000,
      w: 1_500_000,
      d: 900_000,
      h: 30_000,
    });
    expect(table[2]).toMatchObject({ x: 1_420_000, y: 820_000, h: 720_000 });
    const chair = partsOf("chair", { w: 450_000, d: 450_000, h: 900_000 });
    expect(chair.map((part) => part.role)).toEqual(["leg", "leg", "leg", "leg", "cushion", "carcass"]);
    // The seat is 450 mm up; the back rises from it at the chair's back edge.
    expect(chair[4]).toMatchObject({ z: 410_000, h: 40_000 });
    expect(chair[5]).toMatchObject({ y: 0, z: 450_000, h: 450_000 });
    expect(partsOf("rug", { w: 2_000_000, d: 1_500_000, h: 10_000 })).toEqual([
      { role: "rug", x: 0, y: 0, z: 0, w: 2_000_000, d: 1_500_000, h: 10_000 },
    ]);
    // Too small to be built: a plain box.
    expect(partsOf("sofa", { w: 400_000, d: 900_000, h: 800_000 })).toHaveLength(1);
    expect(partsOf("table", { w: 100_000, d: 900_000, h: 750_000 })).toHaveLength(1);
  });

  it("is a plain box for a plain box, a panel, and a size too small to build the kind from", () => {
    const whole = [{ role: "carcass", x: 0, y: 0, z: 0, w: 600_000, d: 400_000, h: 900_000 }];
    expect(partsOf("box", { w: 600_000, d: 400_000, h: 900_000 })).toEqual(whole);
    expect(partsOf("panel", { w: 600_000, d: 400_000, h: 900_000 })).toEqual(whole);
    expect(partsOf("wardrobe", { w: 600_000, d: 15_000, h: 900_000 })).toHaveLength(1);
    expect(partsOf("base_unit", { w: 600_000, d: 600_000, h: 120_000 })).toHaveLength(1);
    expect(partsOf("wardrobe", { w: 0, d: 600_000, h: 900_000 })).toEqual([]);
  });
});

describe("which side of its room a wall is on", () => {
  it("is read from the direction into the room, and is nothing for a slanted wall", () => {
    expect(wallFacing({ x: 0, y: 1 })).toBe("top");
    expect(wallFacing({ x: 0, y: -1 })).toBe("bottom");
    expect(wallFacing({ x: 1, y: 0 })).toBe("left");
    expect(wallFacing({ x: -1, y: 0 })).toBe("right");
    expect(wallFacing({ x: Math.SQRT1_2, y: Math.SQRT1_2 })).toBeNull();
  });
});

describe("the scene of a furnished plan", () => {
  it("has the walls, a floor for every room and the modules where they stand, in metres", () => {
    const of = plan();
    const scene = sceneOf(of, [line(of)]);
    expect(scene).toMatchObject({ version: 1, height: 3 });
    expect(scene.floors).toEqual([
      {
        roomId: of.levels[0]?.rooms[0]?.id,
        name: "Bedroom",
        type: "bedroom",
        points: [
          [0.15, 0.15],
          [4.15, 0.15],
          [4.15, 3.15],
          [0.15, 3.15],
        ],
      },
    ]);
    expect(scene.walls).toHaveLength(extrudeLevel(of.levels[0] ?? never()).length);
    // The door cuts its wall: a piece each side of it and one above.
    expect(scene.walls.filter((wall) => wall.part === "above")).toHaveLength(1);
    expect(scene.walls.every((wall) => wall.size.height > 0 && wall.size.length > 0)).toBe(true);
    const [wardrobe] = scene.modules;
    expect(wardrobe).toMatchObject({ key: "r1.1", kind: "wardrobe", finish: "#b8693d" });
    // 300 mm from the corner along the top wall: the carcass is 1.2 m wide, 582 mm deep, on a 100 mm skirting.
    expect(wardrobe?.parts.find((part) => part.role === "carcass")).toEqual({
      role: "carcass",
      centre: { x: 1.05, y: 0.441, z: 1.1 },
      size: { length: 1.2, thickness: 0.582, height: 2 },
      angleDeg: 0,
    });
    // The doors are at the front, 600 mm into the room.
    const door = wardrobe?.parts.find((part) => part.role === "shutter");
    expect(door?.centre.y).toBeCloseTo(0.15 + 0.591, 6);
  });

  it("turns a module with its wall, and lifts a wall unit and a loft to where they hang", () => {
    const of = plan();
    const scene = sceneOf(of, [
      line(of, { key: "a", wallId: wallOn(of, "right"), fromCornerUm: 0, kind: "box", heightUm: 900_000 }),
      line(of, { key: "b", kind: "wall_unit", heightUm: null, depthUm: 350_000 }),
      line(of, { key: "c", kind: "loft", heightUm: null, floorUm: 2_200_000 }),
    ]);
    const [box, wallUnit, loft] = scene.modules;
    // Against the right wall: 600 mm deep from x = 4.15 m back into the room, 1.2 m down from the corner.
    expect(box?.parts).toEqual([
      {
        role: "carcass",
        centre: { x: 3.85, y: 0.75, z: 0.45 },
        size: { length: 1.2, thickness: 0.6, height: 0.9 },
        angleDeg: 90,
      },
    ]);
    // A wall unit hangs 1.4 m up and is 0.7 m high when its line says neither.
    expect(wallUnit?.parts[0]).toMatchObject({ centre: { z: 1.75 }, size: { height: 0.7 } });
    expect(loft?.parts[0]).toMatchObject({ centre: { z: 2.5 }, size: { height: 0.6 } });
  });

  it("stands a piece free on the floor, measured from the room's own corner, and turns it", () => {
    const of = plan();
    const scene = sceneOf(of, [
      // A table in the middle of the bedroom (its inside starts 150 mm in): 2 m across and 1.5 m down.
      line(of, {
        key: "table",
        wallId: undefined,
        fromCornerUm: undefined,
        floor: { xUm: 2_000_000, yUm: 1_500_000, turnDeg: 0 },
        kind: "table",
        widthUm: 1_500_000,
        depthUm: 900_000,
        heightUm: 750_000,
      }),
      // The same table turned a quarter: its length now runs down the plan.
      line(of, {
        key: "turned",
        floor: { xUm: 2_000_000, yUm: 1_500_000, turnDeg: 90 },
        kind: "box",
        widthUm: 1_500_000,
        depthUm: 900_000,
        heightUm: 400_000,
      }),
    ]);
    const [table, turned] = scene.modules;
    expect(table?.parts.at(-1)).toEqual({
      role: "top",
      centre: { x: 2.15, y: 1.65, z: 0.735 },
      size: { length: 1.5, thickness: 0.9, height: 0.03 },
      angleDeg: 0,
    });
    // Its first leg is 30 mm in from the back left corner.
    expect(table?.parts[0]).toMatchObject({ role: "leg", centre: { x: 1.455, y: 1.255, z: 0.36 } });
    // A place on the floor wins over a wall when a line says both.
    expect(turned?.parts[0]).toMatchObject({ centre: { x: 2.15, y: 1.65, z: 0.2 }, angleDeg: 90 });
  });

  it("leaves out a line whose room or wall is gone, or that has no size", () => {
    const of = plan();
    const scene = sceneOf(of, [
      line(of, { key: "gone room", roomId: "r9" }),
      line(of, { key: "gone wall", wallId: "w99" }),
      line(of, { key: "no width", widthUm: 0 }),
      line(of, { key: "nowhere", wallId: undefined, fromCornerUm: undefined }),
      line(of, { key: "kept" }),
    ]);
    expect(scene.modules.map((module) => module.key)).toEqual(["kept"]);
    expect(sceneOf({ ...of, levels: [] }, [line(of)])).toEqual({
      version: 1,
      height: 3,
      floors: [],
      walls: [],
      modules: [],
      cameras: [],
    });
  });

  it("gives every room places to look from: its door, each corner and above", () => {
    const of = plan();
    const room = of.levels[0]?.rooms[0] ?? never();
    const scene = sceneOf(of, []);
    expect(scene.cameras.map((camera) => camera.key)).toEqual([
      `${room.id}.door`,
      `${room.id}.corner1`,
      `${room.id}.corner2`,
      `${room.id}.corner3`,
      `${room.id}.corner4`,
      `${room.id}.top`,
    ]);
    for (const camera of scene.cameras) {
      // The eye is inside the room, and looks at its middle.
      expect(contains(room.polygon, { x: camera.from.x * 1e6, y: camera.from.y * 1e6 }), camera.key).toBe(
        true,
      );
      expect(camera.to).toMatchObject({ x: 2.15, y: 1.65 });
    }
    // A step inside the door, at eye height; from above, straight down.
    expect(scene.cameras[0]).toMatchObject({ kind: "door", from: { x: 1.1, y: 2.85, z: 1.5 } });
    expect(scene.cameras.at(-1)).toMatchObject({ kind: "top", from: { x: 2.15, y: 1.65 }, to: { z: 0 } });
    expect(scene.cameras.at(-1)?.from.z).toBeGreaterThan(3);
    // A room without a door has no view from one.
    const bare = { ...of, levels: [{ ...(of.levels[0] ?? never()), openings: [] }] };
    expect(sceneOf(bare, []).cameras.some((camera) => camera.kind === "door")).toBe(false);
  });

  it("is the same scene, value for value, every time it is made", () => {
    const of = plan();
    const lines = [line(of), line(of, { key: "r1.2", wallId: wallOn(of, "left"), kind: "study_table" })];
    expect(JSON.stringify(sceneOf(of, lines))).toBe(JSON.stringify(sceneOf(plan(), lines)));
  });
});
