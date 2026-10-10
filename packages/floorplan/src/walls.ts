import type { Level, Opening, Pt, Room, Wall } from "./generated/floorplan.js";
import { polygonProblems, signedArea2, type PolygonProblem, type Vec } from "./geometry.js";

/** How long a wall is along its centre line, to the micrometre. */
export function wallLengthUm(wall: Pick<Wall, "start" | "end">): number {
  return Math.round(Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y));
}

/** The direction a wall runs in, in degrees: 0 points right, 90 points down the picture. */
export function wallAngleDeg(wall: Pick<Wall, "start" | "end">): number {
  const angle = (Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x) * 180) / Math.PI;
  return Object.is(angle, -0) ? 0 : angle;
}

/** The point so far along a wall's centre line from its start; not rounded. */
export function pointAlong(wall: Pick<Wall, "start" | "end">, offsetUm: number): Vec {
  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (length === 0) return { x: wall.start.x, y: wall.start.y };
  return {
    x: wall.start.x + ((wall.end.x - wall.start.x) * offsetUm) / length,
    y: wall.start.y + ((wall.end.y - wall.start.y) * offsetUm) / length,
  };
}

export type LevelProblem =
  | { code: "duplicate_id"; id: string }
  | { code: "wall_no_length"; id: string }
  | { code: "room_shape"; id: string; detail: PolygonProblem[] }
  | { code: "opening_unknown_wall"; id: string }
  | { code: "opening_outside_wall"; id: string }
  | { code: "openings_overlap"; id: string; other: string };

/**
 * What is wrong with a floor beyond what the schema can say: two things under one id, a wall without length, a
 * room whose outline is not a plain closed shape, an opening in no wall, past the end of its wall, or over
 * another opening. Nothing when the floor can be drawn, raised and measured.
 */
export function levelProblems(level: Level): LevelProblem[] {
  const problems: LevelProblem[] = [];
  const ids = new Set<string>();
  for (const thing of [...level.walls, ...level.rooms, ...level.openings, ...level.fixtures]) {
    if (ids.has(thing.id)) problems.push({ code: "duplicate_id", id: thing.id });
    ids.add(thing.id);
  }
  const walls = new Map<string, Wall>();
  for (const wall of level.walls) {
    walls.set(wall.id, wall);
    if (wallLengthUm(wall) === 0) problems.push({ code: "wall_no_length", id: wall.id });
  }
  for (const room of level.rooms) {
    const detail = polygonProblems(room.polygon);
    if (detail.length > 0) problems.push({ code: "room_shape", id: room.id, detail });
  }
  const placed = new Map<string, Opening[]>();
  for (const opening of level.openings) {
    const wall = walls.get(opening.wallId);
    if (!wall) {
      problems.push({ code: "opening_unknown_wall", id: opening.id });
      continue;
    }
    if (opening.offsetUm + opening.widthUm > wallLengthUm(wall)) {
      problems.push({ code: "opening_outside_wall", id: opening.id });
      continue;
    }
    const others = placed.get(wall.id) ?? [];
    const over = others.find(
      (o) => opening.offsetUm < o.offsetUm + o.widthUm && o.offsetUm < opening.offsetUm + opening.widthUm,
    );
    if (over) problems.push({ code: "openings_overlap", id: opening.id, other: over.id });
    placed.set(wall.id, [...others, opening]);
  }
  return problems;
}

/** A wall that runs along one side of a room. */
export interface RoomWall {
  wall: Wall;
  /** Which side of the room's outline it runs along: the side that starts at this point of the outline. */
  edge: number;
  /** The stretch of the wall that faces the room, measured along the wall from its start. */
  fromUm: number;
  toUm: number;
  /** The direction from the wall into the room, of length one. */
  inward: Vec;
}

/**
 * On which side of its room a wall is as the drawing shows it (y runs down the page), from the direction into
 * the room; null for a slanted wall.
 */
export function wallFacing(inward: Vec): "top" | "right" | "bottom" | "left" | null {
  if (inward.y > 0.99) return "top";
  if (inward.y < -0.99) return "bottom";
  if (inward.x > 0.99) return "left";
  if (inward.x < -0.99) return "right";
  return null;
}

/**
 * The walls that run along a room's sides: a wall counts when it is parallel to a side, its centre line is within
 * half its thickness (and a tolerance, for a traced plan) of that side, and the two share a stretch. They come in
 * the order of the room's sides.
 */
export function wallsOfRoom(level: Level, room: Room, toleranceUm = 5_000): RoomWall[] {
  const outline: Pt[] = signedArea2(room.polygon) < 0n ? [...room.polygon].reverse() : room.polygon;
  const found: RoomWall[] = [];
  outline.forEach((p, edge) => {
    const q = outline[(edge + 1) % outline.length] ?? p;
    const sideLength = Math.hypot(q.x - p.x, q.y - p.y);
    if (sideLength === 0) return;
    const along = { x: (q.x - p.x) / sideLength, y: (q.y - p.y) / sideLength };
    // Clockwise on a picture, the inside of the room is to the right of each side.
    const inward = { x: 0 - along.y, y: along.x };
    for (const wall of level.walls) {
      const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
      if (length === 0) continue;
      const dir = { x: (wall.end.x - wall.start.x) / length, y: (wall.end.y - wall.start.y) / length };
      const parallel = Math.abs(dir.x * along.y - dir.y * along.x) * Math.max(length, sideLength);
      if (parallel > toleranceUm) continue;
      // How far the wall's centre line is from the side, measured away from the room.
      const out = -((wall.start.x - p.x) * inward.x + (wall.start.y - p.y) * inward.y);
      if (out < -toleranceUm || out > wall.thicknessUm / 2 + toleranceUm) continue;
      const a = (p.x - wall.start.x) * dir.x + (p.y - wall.start.y) * dir.y;
      const b = (q.x - wall.start.x) * dir.x + (q.y - wall.start.y) * dir.y;
      const fromUm = Math.round(Math.max(0, Math.min(a, b)));
      const toUm = Math.round(Math.min(length, Math.max(a, b)));
      if (toUm - fromUm < UM_SHARED_MIN) continue;
      found.push({ wall, edge, fromUm, toUm, inward });
    }
  });
  return found;
}
/** A wall and a side must share at least this much to belong together (a centimetre). */
const UM_SHARED_MIN = 10_000;
