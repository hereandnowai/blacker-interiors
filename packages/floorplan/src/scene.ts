import { extrudeLevel, type ExtrudeOptions, type WallBox } from "./extrude.js";
import type { FloorPlan, Level, Pt, Room } from "./generated/floorplan.js";
import { centre } from "./geometry.js";
import { placeOnFloor, placeOnWall, type FloorSpot } from "./placement.js";
import { pointAlong, wallsOfRoom } from "./walls.js";

/**
 * A furnished flat as one scene (Phase 3 V2): the walls raised, a floor for every room, what stands against the
 * walls built from its parts, and the places to look from. The browser draws it with Three.js and the render
 * service with Blender, from this one description, so that what a designer arranges is what is rendered. It is
 * worked out in whole micrometres like everything in this package and handed over in metres: x runs right and y
 * down the plan, z is up from the floor, and an angle turns about the upright axis (0 points right, 90 down the
 * plan). The same plan and lines always give the same scene, value for value.
 */

/** What a module is built like. A kind that is not known here is a plain box. */
export const SHAPE_KINDS = [
  "box",
  "wardrobe",
  "loft",
  "base_unit",
  "wall_unit",
  "tall_unit",
  "tv_unit",
  "shoe_rack",
  "crockery_unit",
  "study_table",
  "cot",
  "panel",
  "sofa",
  "table",
  "chair",
  "rug",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/**
 * How high a module of a kind is and how far its foot is from the floor when its line does not say, and how deep
 * it usually is: a loft sits above a wardrobe, a wall unit above a counter.
 */
export const SHAPE_USUAL: Readonly<
  Record<ShapeKind, { heightUm: number; floorUm: number; depthUm: number }>
> = {
  box: { heightUm: 900_000, floorUm: 0, depthUm: 600_000 },
  wardrobe: { heightUm: 2_100_000, floorUm: 0, depthUm: 600_000 },
  loft: { heightUm: 600_000, floorUm: 2_100_000, depthUm: 600_000 },
  base_unit: { heightUm: 850_000, floorUm: 0, depthUm: 600_000 },
  wall_unit: { heightUm: 700_000, floorUm: 1_400_000, depthUm: 350_000 },
  tall_unit: { heightUm: 2_100_000, floorUm: 0, depthUm: 600_000 },
  tv_unit: { heightUm: 450_000, floorUm: 0, depthUm: 400_000 },
  shoe_rack: { heightUm: 1_000_000, floorUm: 0, depthUm: 350_000 },
  crockery_unit: { heightUm: 2_100_000, floorUm: 0, depthUm: 450_000 },
  study_table: { heightUm: 750_000, floorUm: 0, depthUm: 600_000 },
  cot: { heightUm: 450_000, floorUm: 0, depthUm: 1_980_000 },
  panel: { heightUm: 2_400_000, floorUm: 0, depthUm: 18_000 },
  sofa: { heightUm: 800_000, floorUm: 0, depthUm: 900_000 },
  table: { heightUm: 750_000, floorUm: 0, depthUm: 900_000 },
  chair: { heightUm: 900_000, floorUm: 0, depthUm: 450_000 },
  rug: { heightUm: 10_000, floorUm: 0, depthUm: 1_500_000 },
};

/** What a part of a module is, so that each painter can give it its material. */
export type PartRole =
  | "carcass"
  | "shutter"
  | "handle"
  | "skirting"
  | "countertop"
  | "top"
  | "side"
  | "mattress"
  | "headboard"
  | "cushion"
  | "leg"
  | "rug";

/**
 * A part in its module's own frame, whole micrometres: `x` runs along the wall from the module's start, `y` from
 * the wall into the room, `z` up from the module's foot; `w`, `d` and `h` are its size along each.
 */
export interface ModulePart {
  role: PartRole;
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

const BOARD = 18_000;
const SKIRTING = 100_000;
const COUNTERTOP = 40_000;
const OVERHANG = 20_000;
const GAP = 3_000;
const HANDLE = 12_000;
const HANDLE_LENGTH = 160_000;

/** The doors across a front: as many as keep each about half a metre wide, with a hair's gap between them. */
function shutters(
  size: { w: number; d: number },
  bottom: number,
  top: number,
  handle: "middle" | "top" | "bottom" | "none",
): ModulePart[] {
  const count = Math.max(1, Math.round(size.w / 500_000));
  const each = Math.floor(size.w / count);
  const parts: ModulePart[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = i * each;
    const w = (i === count - 1 ? size.w - x : each) - GAP;
    if (w <= 0 || top - bottom <= 0) continue;
    parts.push({ role: "shutter", x, y: size.d - BOARD, z: bottom, w, d: BOARD, h: top - bottom });
    if (handle === "none") continue;
    // Doors open in pairs: the handle is at the edge where two meet, and at the far edge of an odd last one.
    const atEnd = i % 2 === 0 && i !== count - 1;
    const upright = handle === "middle";
    const long = Math.min(HANDLE_LENGTH, Math.floor((upright ? top - bottom : w) / 2));
    const hx = upright
      ? atEnd || count === 1
        ? x + w - 40_000 - HANDLE
        : x + 40_000
      : x + Math.floor((w - long) / 2);
    const hz = upright
      ? bottom + Math.floor((top - bottom - long) / 2)
      : handle === "top"
        ? top - 60_000 - HANDLE
        : bottom + 60_000;
    parts.push({
      role: "handle",
      x: Math.max(x, hx),
      y: size.d,
      z: Math.max(bottom, hz),
      w: upright ? HANDLE : long,
      d: HANDLE,
      h: upright ? long : HANDLE,
    });
  }
  return parts;
}

/**
 * The parts a module of a kind is made of, for its size (PRD M4; P3-Q4): a wardrobe has a skirting, a carcass,
 * doors and handles; a base unit a countertop over its doors; a table a top on two sides. They stay inside the
 * module's size, but for a countertop's overhang, a handle that stands proud of its door and a cot's headboard.
 * A size too small to build the kind from is a plain box.
 */
export function partsOf(kind: ShapeKind, size: { w: number; d: number; h: number }): ModulePart[] {
  const { w, d, h } = size;
  const whole: ModulePart[] = [{ role: "carcass", x: 0, y: 0, z: 0, w, d, h }];
  if (w <= 0 || d <= 0 || h <= 0) return [];
  const front = d - BOARD;
  switch (kind) {
    case "wardrobe":
    case "tall_unit":
    case "crockery_unit":
    case "shoe_rack": {
      if (front <= 0 || h <= SKIRTING + BOARD) return whole;
      return [
        { role: "skirting", x: 0, y: 0, z: 0, w, d: Math.max(BOARD, front - 50_000), h: SKIRTING },
        { role: "carcass", x: 0, y: 0, z: SKIRTING, w, d: front, h: h - SKIRTING },
        ...shutters({ w, d }, SKIRTING, h, kind === "shoe_rack" ? "top" : "middle"),
      ];
    }
    case "base_unit": {
      if (front <= 0 || h <= SKIRTING + COUNTERTOP + BOARD) return whole;
      const top = h - COUNTERTOP;
      return [
        { role: "skirting", x: 0, y: 0, z: 0, w, d: Math.max(BOARD, front - 50_000), h: SKIRTING },
        { role: "carcass", x: 0, y: 0, z: SKIRTING, w, d: front, h: top - SKIRTING },
        ...shutters({ w, d }, SKIRTING, top, "top"),
        { role: "countertop", x: 0, y: 0, z: top, w, d: d + OVERHANG, h: COUNTERTOP },
      ];
    }
    case "wall_unit":
    case "loft": {
      if (front <= 0) return whole;
      return [
        { role: "carcass", x: 0, y: 0, z: 0, w, d: front, h },
        ...shutters({ w, d }, 0, h, kind === "wall_unit" ? "bottom" : "none"),
      ];
    }
    case "tv_unit": {
      if (front <= 0 || h <= BOARD * 2) return whole;
      return [
        { role: "carcass", x: 0, y: 0, z: 0, w, d: front, h: h - BOARD },
        ...shutters({ w, d }, 0, h - BOARD, "none"),
        { role: "top", x: 0, y: 0, z: h - BOARD, w, d, h: BOARD },
      ];
    }
    case "study_table": {
      const top = 25_000;
      if (w <= BOARD * 3 || h <= top + BOARD) return whole;
      return [
        { role: "side", x: 0, y: 0, z: 0, w: BOARD, d, h: h - top },
        { role: "side", x: w - BOARD, y: 0, z: 0, w: BOARD, d, h: h - top },
        // The panel at the back, from knee height up.
        {
          role: "carcass",
          x: BOARD,
          y: 0,
          z: Math.floor((h - top) / 2),
          w: w - BOARD * 2,
          d: BOARD,
          h: h - top - Math.floor((h - top) / 2),
        },
        { role: "top", x: 0, y: 0, z: h - top, w, d, h: top },
      ];
    }
    case "cot": {
      const mattress = 150_000;
      const head = 50_000;
      if (h <= mattress + BOARD || d <= head * 2 || w <= 40_000) return whole;
      return [
        // The headboard stands at the wall and rises above the bed.
        { role: "headboard", x: 0, y: 0, z: 0, w, d: head, h: h + 450_000 },
        { role: "carcass", x: 0, y: head, z: 0, w, d: d - head, h: h - mattress },
        {
          role: "mattress",
          x: 20_000,
          y: head,
          z: h - mattress,
          w: w - 40_000,
          d: d - head - 20_000,
          h: mattress,
        },
      ];
    }
    case "sofa": {
      // Its back is at y = 0: a base, a back, an arm at each end, and seat cushions between the arms.
      const arm = 150_000;
      const back = 200_000;
      const base = Math.min(300_000, Math.floor(h / 2));
      const seat = 120_000;
      if (w <= arm * 2 + 200_000 || d <= back + 200_000 || h <= base + seat) return whole;
      const between = w - arm * 2;
      const count = Math.max(1, Math.round(between / 650_000));
      const each = Math.floor(between / count);
      return [
        { role: "carcass", x: 0, y: 0, z: 0, w, d, h: base },
        { role: "carcass", x: 0, y: 0, z: base, w, d: back, h: h - base },
        { role: "side", x: 0, y: back, z: base, w: arm, d: d - back, h: Math.min(h - base, 300_000) },
        { role: "side", x: w - arm, y: back, z: base, w: arm, d: d - back, h: Math.min(h - base, 300_000) },
        ...Array.from({ length: count }, (_, i): ModulePart => {
          const x = arm + i * each;
          return {
            role: "cushion",
            x,
            y: back,
            z: base,
            w: (i === count - 1 ? w - arm - x : each) - GAP,
            d: d - back,
            h: seat,
          };
        }),
      ];
    }
    case "table": {
      const top = 30_000;
      const leg = 50_000;
      const inset = 30_000;
      if (w <= (leg + inset) * 2 || d <= (leg + inset) * 2 || h <= top + 10_000) return whole;
      const legAt = (x: number, y: number): ModulePart => ({
        role: "leg",
        x,
        y,
        z: 0,
        w: leg,
        d: leg,
        h: h - top,
      });
      return [
        legAt(inset, inset),
        legAt(w - inset - leg, inset),
        legAt(w - inset - leg, d - inset - leg),
        legAt(inset, d - inset - leg),
        { role: "top", x: 0, y: 0, z: h - top, w, d, h: top },
      ];
    }
    case "chair": {
      const leg = 35_000;
      const seatTop = Math.min(450_000, Math.floor(h / 2));
      const seat = 40_000;
      if (w <= leg * 3 || d <= leg * 3 || seatTop <= seat || h <= seatTop) return whole;
      const legAt = (x: number, y: number): ModulePart => ({
        role: "leg",
        x,
        y,
        z: 0,
        w: leg,
        d: leg,
        h: seatTop - seat,
      });
      return [
        legAt(0, 0),
        legAt(w - leg, 0),
        legAt(w - leg, d - leg),
        legAt(0, d - leg),
        { role: "cushion", x: 0, y: 0, z: seatTop - seat, w, d, h: seat },
        // The back rises from the seat at the chair's back edge.
        { role: "carcass", x: 0, y: 0, z: seatTop, w, d: leg, h: h - seatTop },
      ];
    }
    case "rug":
      return [{ role: "rug", x: 0, y: 0, z: 0, w, d, h }];
    case "panel":
    case "box":
      return whole;
  }
}

/** A box that stands in the scene, as a wall does: metres, with its length along `angleDeg`. */
export interface SceneBox {
  centre: { x: number; y: number; z: number };
  size: { length: number; thickness: number; height: number };
  angleDeg: number;
}

/**
 * A line of a design that has a place: in which room, how large, what it is, and where: against a wall (which
 * one, and how far from the room's corner along it it starts) or free on the floor (`floor`, which wins when
 * both are said; its middle is measured from the top left corner of the room's own box on the plan).
 */
export interface SceneLine {
  /** What the line is called in the scene: stable for the same line of the same design. */
  key: string;
  roomId: string;
  wallId?: string | undefined;
  fromCornerUm?: number | undefined;
  floor?: FloorSpot | undefined;
  widthUm: number;
  depthUm: number;
  /** Its height, and how far its foot is from the floor; null takes what is usual for its kind. */
  heightUm: number | null;
  floorUm: number | null;
  kind: ShapeKind;
  /** Its finish as each painter knows it (a colour as `#rrggbb` for now); null takes the painter's own. */
  finish: string | null;
}

export interface SceneModule {
  key: string;
  roomId: string;
  kind: ShapeKind;
  finish: string | null;
  parts: (SceneBox & { role: PartRole })[];
}

/** A place to look from: where the eye is, what it looks at, and how wide it sees. */
export interface SceneCamera {
  key: string;
  roomId: string;
  kind: "door" | "corner" | "top";
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  fovDeg: number;
}

export interface Scene {
  version: 1;
  /** Floor to ceiling, in metres. */
  height: number;
  floors: { roomId: string; name: string; type: string; points: [number, number][] }[];
  walls: (SceneBox & { wallId: string; part: WallBox["part"] })[];
  modules: SceneModule[];
  cameras: SceneCamera[];
}

/** The top left corner of a room's own box on the plan: what a piece on its floor is measured from. */
export function roomCorner(room: Room): Pt {
  return {
    x: Math.min(...room.polygon.map((p) => p.x)),
    y: Math.min(...room.polygon.map((p) => p.y)),
  };
}

/** Micrometres as metres, to the micrometre. */
const m = (um: number): number => Math.round(um) / 1_000_000;
const EYE = 1_500_000;
const LOOK_AT = 1_100_000;

function camerasOf(level: Level, room: Room, wallHeight: number): SceneCamera[] {
  if (room.polygon.length < 3) return [];
  const mid = centre(room.polygon);
  const to = { x: m(mid.x), y: m(mid.y), z: m(LOOK_AT) };
  const cameras: SceneCamera[] = [];
  // From the first door of the room, a step inside it.
  for (const side of wallsOfRoom(level, room)) {
    const door = level.openings.find((o) => o.wallId === side.wall.id && o.kind !== "window");
    if (!door) continue;
    const on = pointAlong(side.wall, door.offsetUm + door.widthUm / 2);
    const inside = side.wall.thicknessUm / 2 + 300_000;
    cameras.push({
      key: `${room.id}.door`,
      roomId: room.id,
      kind: "door",
      from: { x: m(on.x + side.inward.x * inside), y: m(on.y + side.inward.y * inside), z: m(EYE) },
      to,
      fovDeg: 70,
    });
    break;
  }
  // From each corner, drawn in towards the middle so that the eye is not inside a wall.
  room.polygon.forEach((corner: Pt, i) => {
    const away = Math.hypot(mid.x - corner.x, mid.y - corner.y);
    if (away === 0) return;
    const step = Math.min(450_000, away / 3);
    cameras.push({
      key: `${room.id}.corner${String(i + 1)}`,
      roomId: room.id,
      kind: "corner",
      from: {
        x: m(corner.x + ((mid.x - corner.x) / away) * step),
        y: m(corner.y + ((mid.y - corner.y) / away) * step),
        z: m(EYE),
      },
      to,
      fovDeg: 75,
    });
  });
  // From above: high enough to see the whole room, looking straight down at its floor.
  const reach = Math.max(...room.polygon.map((p) => Math.hypot(p.x - mid.x, p.y - mid.y)));
  cameras.push({
    key: `${room.id}.top`,
    roomId: room.id,
    kind: "top",
    from: { x: m(mid.x), y: m(mid.y), z: m(Math.max(wallHeight, reach * 2.4)) },
    to: { x: m(mid.x), y: m(mid.y), z: 0 },
    fovDeg: 50,
  });
  return cameras;
}

/**
 * The scene of a plan with the lines of a design that have a place. A line whose room or wall is no longer in
 * the plan, or that has no width or depth, is left out: the design's page says what is wrong with it.
 */
export function sceneOf(plan: FloorPlan, lines: readonly SceneLine[], options: ExtrudeOptions = {}): Scene {
  const wallHeight = options.wallHeightUm ?? 3_000_000;
  const level = plan.levels[0];
  if (!level) return { version: 1, height: m(wallHeight), floors: [], walls: [], modules: [], cameras: [] };
  const modules: SceneModule[] = [];
  for (const line of lines) {
    const room = level.rooms.find((r) => r.id === line.roomId);
    if (!room || line.widthUm <= 0 || line.depthUm <= 0) continue;
    const size = { widthUm: line.widthUm, depthUm: line.depthUm };
    const corner = roomCorner(room);
    const at = line.floor
      ? placeOnFloor(
          { xUm: corner.x + line.floor.xUm, yUm: corner.y + line.floor.yUm, turnDeg: line.floor.turnDeg },
          size,
        )
      : line.wallId === undefined
        ? null
        : placeOnWall(level, room, line.wallId, line.fromCornerUm ?? 0, size);
    const [p0, p1, , p3] = at?.polygon ?? [];
    if (!at || !p0 || !p1 || !p3) continue;
    const usual = SHAPE_USUAL[line.kind];
    const foot = Math.max(0, line.floorUm ?? usual.floorUm);
    const height = line.heightUm ?? usual.heightUm;
    // The module's own frame on the plan: along the wall, and from the wall into the room.
    const along = { x: (p1.x - p0.x) / line.widthUm, y: (p1.y - p0.y) / line.widthUm };
    const into = { x: (p3.x - p0.x) / line.depthUm, y: (p3.y - p0.y) / line.depthUm };
    modules.push({
      key: line.key,
      roomId: room.id,
      kind: line.kind,
      finish: line.finish,
      parts: partsOf(line.kind, { w: line.widthUm, d: line.depthUm, h: height }).map((part) => {
        const cx = part.x + part.w / 2;
        const cy = part.y + part.d / 2;
        return {
          role: part.role,
          centre: {
            x: m(p0.x + along.x * cx + into.x * cy),
            y: m(p0.y + along.y * cx + into.y * cy),
            z: m(foot + part.z + part.h / 2),
          },
          size: { length: m(part.w), thickness: m(part.d), height: m(part.h) },
          angleDeg: at.angleDeg,
        };
      }),
    });
  }
  return {
    version: 1,
    height: m(wallHeight),
    floors: level.rooms.map((room) => ({
      roomId: room.id,
      name: room.name,
      type: room.type,
      points: room.polygon.map((p): [number, number] => [m(p.x), m(p.y)]),
    })),
    walls: extrudeLevel(level, options).map((box) => ({
      wallId: box.wallId,
      part: box.part,
      centre: { x: m(box.centre.x), y: m(box.centre.y), z: m(box.centre.z) },
      size: { length: m(box.size.length), thickness: m(box.size.thickness), height: m(box.size.height) },
      angleDeg: box.angleDeg,
    })),
    modules,
    cameras: level.rooms.flatMap((room) => camerasOf(level, room, wallHeight)),
  };
}
