import type { Level, Opening, Wall } from "./generated/floorplan.js";
import { pointAlong, wallAngleDeg, wallLengthUm } from "./walls.js";

/**
 * A block of wall for the 3D view: a box that stands on the plan. `centre.x` and `centre.y` are on the plan,
 * `centre.z` is up from the floor; the box is `length` along the wall, `thickness` across it and `height` up,
 * turned by `angleDeg` about the upright axis (0 points right, 90 down the picture). Whole micrometres.
 */
export interface WallBox {
  wallId: string;
  /** The wall itself, or what is left of it above or below an opening. */
  part: "wall" | "above" | "below";
  openingId?: string;
  centre: { x: number; y: number; z: number };
  size: { length: number; thickness: number; height: number };
  angleDeg: number;
}

export interface ExtrudeOptions {
  /** Floor to ceiling. Default 3 m. */
  wallHeightUm?: number;
  /** How high a door, an arch or a sliding door is when the plan does not say. Default 2.1 m. */
  doorHeightUm?: number;
  /** Where a window starts and how high it is when the plan does not say. Defaults 0.9 m and 1.2 m. */
  windowSillUm?: number;
  windowHeightUm?: number;
}

/** Closer than this, two walls stand on one line, and a stretch is no stretch: a millimetre. */
const SAME_UM = 1_000;

/**
 * The stretch of wall `a` that wall `b` also stands on, in `a`'s own measure from its start: both run along one
 * line, are as thick as each other, and overlap. Null when they do not. Two rooms that are drawn each with its
 * own walls meet in such a pair.
 */
function sharedStretch(a: Wall, b: Wall): { from: number; to: number } | null {
  const length = wallLengthUm(a);
  const other = wallLengthUm(b);
  if (length === 0 || other === 0 || a.thicknessUm !== b.thicknessUm) return null;
  const dir = { x: (a.end.x - a.start.x) / length, y: (a.end.y - a.start.y) / length };
  const along = (p: { x: number; y: number }): number =>
    (p.x - a.start.x) * dir.x + (p.y - a.start.y) * dir.y;
  const off = (p: { x: number; y: number }): number =>
    Math.abs((p.x - a.start.x) * dir.y - (p.y - a.start.y) * dir.x);
  if (off(b.start) > SAME_UM || off(b.end) > SAME_UM) return null;
  const from = Math.max(0, Math.min(along(b.start), along(b.end)));
  const to = Math.min(length, Math.max(along(b.start), along(b.end)));
  return to - from > SAME_UM ? { from: Math.round(from), to: Math.round(to) } : null;
}

/**
 * Raises the walls of a floor into boxes (ADR-0005: walls as boxes, openings as cut-outs). A wall is cut along
 * its length around its openings: full height where there is none, and above a door or above and below a window
 * what is left of the wall. An opening that does not lie in its wall is left out here; `levelProblems` names it.
 *
 * Where two walls stand on the same line (two rooms drawn each with its own walls, side by side), the stretch
 * they share is raised once, by the wall that comes first, and a door or a window in either of them opens it:
 * two boxes in one place would hide the opening, and draw badly.
 */
export function extrudeLevel(level: Level, options: ExtrudeOptions = {}): WallBox[] {
  const wallHeight = options.wallHeightUm ?? 3_000_000;
  const doorHeight = options.doorHeightUm ?? 2_100_000;
  const windowSill = options.windowSillUm ?? 900_000;
  const windowHeight = options.windowHeightUm ?? 1_200_000;
  const boxes: WallBox[] = [];
  level.walls.forEach((wall, index) => {
    const length = wallLengthUm(wall);
    if (length === 0) return;
    const angleDeg = wallAngleDeg(wall);
    const box = (
      part: WallBox["part"],
      from: number,
      to: number,
      bottom: number,
      top: number,
      opening?: Opening,
    ): void => {
      if (to <= from || top <= bottom) return;
      const middle = pointAlong(wall, (from + to) / 2);
      boxes.push({
        wallId: wall.id,
        part,
        ...(opening ? { openingId: opening.id } : {}),
        centre: { x: Math.round(middle.x), y: Math.round(middle.y), z: Math.round((bottom + top) / 2) },
        size: { length: to - from, thickness: wall.thicknessUm, height: top - bottom },
        angleDeg,
      });
    };
    // The openings that cut this wall, in its own measure: its own, and those of a wall that stands on it.
    const cuts: { from: number; to: number; opening: Opening }[] = level.openings
      .filter((o) => o.wallId === wall.id && o.offsetUm + o.widthUm <= length)
      .map((o) => ({ from: o.offsetUm, to: o.offsetUm + o.widthUm, opening: o }));
    // What an earlier wall already raises of this one.
    const taken: { from: number; to: number }[] = [];
    level.walls.forEach((other, at) => {
      if (at === index) return;
      const shared = sharedStretch(wall, other);
      if (!shared) return;
      if (at < index) taken.push(shared);
      const otherLength = wallLengthUm(other);
      const dir = { x: (wall.end.x - wall.start.x) / length, y: (wall.end.y - wall.start.y) / length };
      for (const o of level.openings) {
        if (o.wallId !== other.id || o.offsetUm + o.widthUm > otherLength) continue;
        const p = pointAlong(other, o.offsetUm);
        const q = pointAlong(other, o.offsetUm + o.widthUm);
        const a = (p.x - wall.start.x) * dir.x + (p.y - wall.start.y) * dir.y;
        const b = (q.x - wall.start.x) * dir.x + (q.y - wall.start.y) * dir.y;
        const from = Math.round(Math.max(0, Math.min(a, b)));
        const to = Math.round(Math.min(length, Math.max(a, b)));
        if (to - from > SAME_UM) cuts.push({ from, to, opening: o });
      }
    });
    cuts.sort((a, b) => a.from - b.from);
    taken.sort((a, b) => a.from - b.from);
    // The stretches of this wall that are its own to raise.
    const spans: { from: number; to: number }[] = [];
    let free = 0;
    for (const stretch of taken) {
      if (stretch.from > free) spans.push({ from: free, to: stretch.from });
      free = Math.max(free, stretch.to);
    }
    if (free < length) spans.push({ from: free, to: length });
    for (const span of spans) {
      let cursor = span.from;
      for (const cut of cuts) {
        const from = Math.max(cut.from, span.from);
        const to = Math.min(cut.to, span.to);
        if (to <= from) continue;
        if (from < cursor) continue; // over the one before it: left out, and named by levelProblems
        box("wall", cursor, from, 0, wallHeight);
        const { opening } = cut;
        const isWindow = opening.kind === "window";
        const sill = Math.min(wallHeight, opening.sillUm ?? (isWindow ? windowSill : 0));
        const top = Math.min(wallHeight, sill + (opening.heightUm ?? (isWindow ? windowHeight : doorHeight)));
        box("below", from, to, 0, sill, opening);
        box("above", from, to, top, wallHeight, opening);
        cursor = to;
      }
      box("wall", cursor, span.to, 0, wallHeight);
    }
  });
  return boxes;
}
