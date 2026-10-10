import type { Level, Opening } from "./generated/floorplan.js";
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

/**
 * Raises the walls of a floor into boxes (ADR-0005: walls as boxes, openings as cut-outs). A wall is cut along
 * its length around its openings: full height where there is none, and above a door or above and below a window
 * what is left of the wall. An opening that does not lie in its wall is left out here; `levelProblems` names it.
 */
export function extrudeLevel(level: Level, options: ExtrudeOptions = {}): WallBox[] {
  const wallHeight = options.wallHeightUm ?? 3_000_000;
  const doorHeight = options.doorHeightUm ?? 2_100_000;
  const windowSill = options.windowSillUm ?? 900_000;
  const windowHeight = options.windowHeightUm ?? 1_200_000;
  const boxes: WallBox[] = [];
  for (const wall of level.walls) {
    const length = wallLengthUm(wall);
    if (length === 0) continue;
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
    let cursor = 0;
    const openings = level.openings
      .filter((o) => o.wallId === wall.id && o.offsetUm + o.widthUm <= length)
      .sort((a, b) => a.offsetUm - b.offsetUm);
    for (const opening of openings) {
      if (opening.offsetUm < cursor) continue; // over the one before it: left out, and named by levelProblems
      box("wall", cursor, opening.offsetUm, 0, wallHeight);
      const isWindow = opening.kind === "window";
      const sill = Math.min(wallHeight, opening.sillUm ?? (isWindow ? windowSill : 0));
      const top = Math.min(wallHeight, sill + (opening.heightUm ?? (isWindow ? windowHeight : doorHeight)));
      const end = opening.offsetUm + opening.widthUm;
      box("below", opening.offsetUm, end, 0, sill, opening);
      box("above", opening.offsetUm, end, top, wallHeight, opening);
      cursor = end;
    }
    box("wall", cursor, length, 0, wallHeight);
  }
  return boxes;
}
