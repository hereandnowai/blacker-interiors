import type { Level, Pt, Room } from "./generated/floorplan.js";
import { convexInside, convexOverlap, type Vec } from "./geometry.js";
import { pointAlong, wallAngleDeg, wallsOfRoom, type RoomWall } from "./walls.js";

/** What a catalogue module takes up on the floor: its width along the wall and its depth into the room. */
export interface ModuleSize {
  widthUm: number;
  depthUm: number;
}

/** A module where it stands: flush against a wall of a room. */
export interface Placement {
  wallId: string;
  /** Where the module starts, along the wall from the wall's start. */
  offsetUm: number;
  /** Its outline on the floor: the two corners at the wall first, then the two in the room. */
  polygon: Pt[];
  /** The direction of the wall it stands against, as `wallAngleDeg` gives it. */
  angleDeg: number;
}

const round = (p: Vec): Pt => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** The outline of a box that starts so far along a wall, stands off its face by `fromFace`, and is so wide and deep. */
function boxAt(side: RoomWall, offsetUm: number, widthUm: number, fromFace: number, depthUm: number): Pt[] {
  const face = side.wall.thicknessUm / 2 + fromFace;
  const corner = (along: number, into: number): Pt => {
    const on = pointAlong(side.wall, along);
    return round({ x: on.x + side.inward.x * (face + into), y: on.y + side.inward.y * (face + into) });
  };
  return [
    corner(offsetUm, 0),
    corner(offsetUm + widthUm, 0),
    corner(offsetUm + widthUm, depthUm),
    corner(offsetUm, depthUm),
  ];
}

/**
 * Puts a module against the wall of the room that is nearest to where it was dropped (ADR-0005 "snapping"): flush
 * with the wall's face, centred on the point as far as the wall allows, and never past the end of the stretch of
 * wall that faces the room. Null when the room has no wall to stand against. A module that is wider than the
 * wall is still placed, at the start of the wall; `placementProblems` says that it does not fit.
 */
export function snapToWall(level: Level, room: Room, point: Pt, module: ModuleSize): Placement | null {
  let best: { side: RoomWall; away: number } | null = null;
  for (const side of wallsOfRoom(level, room)) {
    const start = pointAlong(side.wall, side.fromUm);
    const end = pointAlong(side.wall, side.toUm);
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const t = Math.max(
      0,
      Math.min(
        1,
        ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) /
          (length * length),
      ),
    );
    const away = Math.hypot(
      point.x - (start.x + (end.x - start.x) * t),
      point.y - (start.y + (end.y - start.y) * t),
    );
    if (!best || away < best.away) best = { side, away };
  }
  if (!best) return null;
  const { side } = best;
  const length = Math.hypot(side.wall.end.x - side.wall.start.x, side.wall.end.y - side.wall.start.y);
  const along =
    ((point.x - side.wall.start.x) * (side.wall.end.x - side.wall.start.x) +
      (point.y - side.wall.start.y) * (side.wall.end.y - side.wall.start.y)) /
    length;
  const last = Math.max(side.fromUm, side.toUm - module.widthUm);
  const offsetUm = Math.round(Math.max(side.fromUm, Math.min(last, along - module.widthUm / 2)));
  return {
    wallId: side.wall.id,
    offsetUm,
    polygon: boxAt(side, offsetUm, module.widthUm, 0, module.depthUm),
    angleDeg: wallAngleDeg(side.wall),
  };
}

/**
 * Puts a module against a named wall of a room, so far from the room's corner along that wall: where a person
 * says it stands, typed instead of dropped. Null when that wall does not run along the room. Nothing is moved to
 * make it fit: `placementProblems` says what is wrong with where it stands.
 */
export function placeOnWall(
  level: Level,
  room: Room,
  wallId: string,
  fromCornerUm: number,
  module: ModuleSize,
): Placement | null {
  const side = wallsOfRoom(level, room).find((s) => s.wall.id === wallId);
  if (!side) return null;
  const offsetUm = Math.round(side.fromUm + Math.max(0, fromCornerUm));
  return {
    wallId,
    offsetUm,
    polygon: boxAt(side, offsetUm, module.widthUm, 0, module.depthUm),
    angleDeg: wallAngleDeg(side.wall),
  };
}

/** Where a piece stands free on the floor: its middle on the plan, and how far it is turned. */
export interface FloorSpot {
  xUm: number;
  yUm: number;
  /** 0 has its back to the top of the plan and faces down it; it turns the way a clock does on the plan. */
  turnDeg: number;
}

/**
 * The outline of a piece that stands free on the floor (a sofa, a table): so wide and deep about its middle,
 * turned. The two corners at its back come first, then the two at its front, as for a module at a wall.
 */
export function placeOnFloor(spot: FloorSpot, size: ModuleSize): { polygon: Pt[]; angleDeg: number } {
  const turn = (spot.turnDeg * Math.PI) / 180;
  const along = { x: Math.cos(turn), y: Math.sin(turn) };
  const into = { x: 0 - Math.sin(turn), y: Math.cos(turn) };
  const corner = (a: number, b: number): Pt =>
    round({ x: spot.xUm + along.x * a + into.x * b, y: spot.yUm + along.y * a + into.y * b });
  const w = size.widthUm / 2;
  const d = size.depthUm / 2;
  return { polygon: [corner(-w, -d), corner(w, -d), corner(w, d), corner(-w, d)], angleDeg: spot.turnDeg };
}

/**
 * What is wrong with where a piece stands on the floor: part of it is outside the room (`outside_room`), or it
 * lies over something else (`overlaps_module`). A rug lies under things and is asked about neither here.
 */
export function floorProblems(
  room: Room,
  polygon: readonly Pt[],
  others: readonly { polygon: readonly Pt[] }[] = [],
): PlacementProblem[] {
  const problems: PlacementProblem[] = [];
  if (!convexInside(polygon, room.polygon)) problems.push("outside_room");
  if (others.some((other) => convexOverlap(polygon, other.polygon))) problems.push("overlaps_module");
  return problems;
}

export type PlacementProblem =
  | "not_on_a_wall"
  | "wider_than_wall"
  | "outside_room"
  | "overlaps_module"
  | "blocks_opening"
  | "no_clearance";

export interface Clearances {
  /** Free floor in front of a module, and in front of a door, an arch or a sliding door. Default 600 mm. */
  frontUm?: number;
  /** How far a window's wall must stay free in front of it. Default 100 mm: only what stands against it is in its way. */
  windowUm?: number;
}

/**
 * What is wrong with where a module stands (ADR-0005 "clearance checks"; PRD M4: the app warns when something
 * does not fit or blocks a door). Nothing when it fits.
 *
 * - `not_on_a_wall`: the wall it names does not run along this room.
 * - `wider_than_wall`: it is wider than the stretch of wall that faces the room, or runs past its end.
 * - `outside_room`: part of it is outside the room's outline.
 * - `overlaps_module`: it lies over another module.
 * - `blocks_opening`: it stands in front of a door, an arch or a sliding door (the floor a door swings over, or
 *   the passage through it), or against a window.
 * - `no_clearance`: the floor in front of it is not free, or not inside the room.
 */
export function placementProblems(
  level: Level,
  room: Room,
  placement: Placement,
  module: ModuleSize,
  others: readonly { polygon: readonly Pt[] }[] = [],
  clearances: Clearances = {},
): PlacementProblem[] {
  const frontUm = clearances.frontUm ?? 600_000;
  const windowUm = clearances.windowUm ?? 100_000;
  const sides = wallsOfRoom(level, room);
  const side = sides.find((s) => s.wall.id === placement.wallId);
  if (!side) return ["not_on_a_wall"];
  const problems: PlacementProblem[] = [];
  if (module.widthUm > side.toUm - side.fromUm || placement.offsetUm + module.widthUm > side.toUm)
    problems.push("wider_than_wall");
  if (!convexInside(placement.polygon, room.polygon)) problems.push("outside_room");
  if (others.some((other) => convexOverlap(placement.polygon, other.polygon)))
    problems.push("overlaps_module");
  const blocks = level.openings.some((opening) => {
    const at = sides.find((s) => s.wall.id === opening.wallId);
    if (!at) return false;
    // A door needs the floor it swings over; an arch or a sliding door needs the passage through it.
    const deep =
      opening.kind === "window"
        ? windowUm
        : opening.kind === "door"
          ? Math.max(frontUm, opening.widthUm)
          : frontUm;
    return convexOverlap(placement.polygon, boxAt(at, opening.offsetUm, opening.widthUm, 0, deep));
  });
  if (blocks) problems.push("blocks_opening");
  const front = boxAt(side, placement.offsetUm, module.widthUm, module.depthUm, frontUm);
  if (!convexInside(front, room.polygon) || others.some((other) => convexOverlap(front, other.polygon)))
    problems.push("no_clearance");
  return problems;
}
