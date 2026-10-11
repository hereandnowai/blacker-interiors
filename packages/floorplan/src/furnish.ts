import type { Level, Pt, Room } from "./generated/floorplan.js";
import { floorProblems, placementProblems, placeOnFloor, placeOnWall, type ModuleSize } from "./placement.js";
import { roomCorner, SHAPE_USUAL, type ShapeKind } from "./scene.js";
import { wallsOfRoom } from "./walls.js";

/**
 * A first furnishing of a room, by rule (PRD 8, step 5: "place catalog modules snapped to walls with clearance
 * checks"). No model and no chance is involved: the same room gives the same furnishing. What usually goes into
 * a room of a kind is a list of pieces in order of importance; each is put where it really fits (flush against a
 * wall, inside the room, clear of doors and windows, with floor to stand on in front of it, over nothing else),
 * cut narrower if it must be, and left out if it fits nowhere. It is a start for a designer, not a design.
 */
export interface StarterPiece {
  kind: ShapeKind;
  /**
   * `wall`: stands against a wall. `floor`: stands free in the room. `above`: hangs over the piece of the kind
   * named in `over`, on the same wall, as wide and at the same place (a loft over a wardrobe).
   */
  where: "wall" | "floor" | "above";
  over?: ShapeKind;
  /** How wide it would like to be, and the least it may be cut down to (a piece `above` takes its width from below). */
  widthUm?: number;
  minWidthUm?: number;
  /** How deep it is, when not what is usual for its kind. */
  depthUm?: number;
}

const mm = (millimetres: number): number => millimetres * 1_000;
const wall = (kind: ShapeKind, width: number, least: number, depth?: number): StarterPiece => ({
  kind,
  where: "wall",
  widthUm: mm(width),
  minWidthUm: mm(least),
  ...(depth === undefined ? {} : { depthUm: mm(depth) }),
});
const above = (kind: ShapeKind, over: ShapeKind): StarterPiece => ({ kind, where: "above", over });
const free = (kind: ShapeKind, width: number, depth: number): StarterPiece => ({
  kind,
  where: "floor",
  widthUm: mm(width),
  minWidthUm: mm(width),
  depthUm: mm(depth),
});

/**
 * What a room of each kind usually gets, most important first. Sizes are common ones in millimetres; a firm
 * changes the result in the design, where every line can be resized, moved or removed.
 */
export const ROOM_STARTERS: Readonly<Record<Room["type"], readonly StarterPiece[]>> = {
  master_bedroom: [
    wall("wardrobe", 2400, 1200),
    above("loft", "wardrobe"),
    wall("cot", 1800, 1500),
    wall("study_table", 1200, 900),
  ],
  bedroom: [
    wall("wardrobe", 1800, 900),
    above("loft", "wardrobe"),
    wall("cot", 1500, 900),
    wall("study_table", 1050, 750),
  ],
  living: [
    wall("tv_unit", 1800, 1200),
    wall("sofa", 2100, 1500),
    free("rug", 2000, 1500),
    wall("shoe_rack", 900, 600),
  ],
  dining: [wall("crockery_unit", 1200, 900), free("table", 1500, 900)],
  kitchen: [wall("base_unit", 2400, 1200), above("wall_unit", "base_unit"), wall("tall_unit", 600, 600)],
  study: [wall("study_table", 1500, 900), wall("tall_unit", 900, 600, 350)],
  foyer: [wall("shoe_rack", 900, 600)],
  pooja: [wall("box", 900, 600, 450)],
  utility: [wall("base_unit", 900, 600)],
  toilet: [],
  balcony: [],
  passage: [],
  ots: [],
  other: [],
};

/** A piece where the furnishing put it. Exactly one of `wall` and `floor` says where. */
export interface FurnishedPiece {
  kind: ShapeKind;
  widthUm: number;
  depthUm: number;
  /** Against this wall, so far from the room's corner along it. */
  wall: { wallId: string; fromCornerUm: number } | null;
  /** Or free on the floor: its middle from the top left corner of the room's own box, and its turn. */
  floor: { xUm: number; yUm: number; turnDeg: number } | null;
  /** Its outline on the plan. */
  polygon: Pt[];
}

export interface Furnishing {
  placed: FurnishedPiece[];
  /** The kinds that fitted nowhere and were left out. */
  left: ShapeKind[];
}

/** What already stands in the room, with what it takes to judge it again once something is added. */
interface Standing {
  polygon: Pt[];
  /** For a piece at a wall: where it stands, so that the floor in front of it can be kept free. */
  at: { wallId: string; fromCornerUm: number; size: ModuleSize } | null;
}

/**
 * Whether what stands in the room still stands well once a new outline is added: the new piece may not take the
 * floor that an earlier one needs free in front of it.
 */
function othersStillFit(level: Level, room: Room, standing: readonly Standing[], added: Pt[]): boolean {
  return standing.every((piece) => {
    if (!piece.at) return true;
    const again = placeOnWall(level, room, piece.at.wallId, piece.at.fromCornerUm, piece.at.size);
    const others = [...standing.filter((other) => other !== piece), { polygon: added }];
    return again !== null && placementProblems(level, room, again, piece.at.size, others).length === 0;
  });
}

/** A piece is cut narrower by this much at a time, and tried along a wall this far apart. */
const NARROWER_BY = 150_000;
const ALONG_BY = 100_000;

/** The places to try along a stretch of wall: the corner, the far corner, then the steps between. */
function places(freeUm: number): number[] {
  const out = [0, freeUm];
  for (let at = ALONG_BY; at < freeUm; at += ALONG_BY) out.push(at);
  return [...new Set(out)];
}

/** The widest way a piece fits against a wall of the room: the longest wall first, and the corners before the middle. */
function againstWall(
  level: Level,
  room: Room,
  piece: StarterPiece,
  depthUm: number,
  standing: readonly Standing[],
): FurnishedPiece | null {
  const wanted = piece.widthUm ?? 0;
  const least = Math.min(wanted, piece.minWidthUm ?? wanted);
  const sides = wallsOfRoom(level, room)
    .map((side, order) => ({ side, order, stretch: side.toUm - side.fromUm }))
    .sort((a, b) => b.stretch - a.stretch || a.order - b.order);
  for (let widthUm = wanted; widthUm >= least && widthUm > 0; widthUm -= NARROWER_BY) {
    const size: ModuleSize = { widthUm, depthUm };
    for (const { side, stretch } of sides) {
      if (widthUm > stretch) continue;
      for (const fromCornerUm of places(stretch - widthUm)) {
        const at = placeOnWall(level, room, side.wall.id, fromCornerUm, size);
        if (
          at &&
          placementProblems(level, room, at, size, standing).length === 0 &&
          othersStillFit(level, room, standing, at.polygon)
        )
          return {
            kind: piece.kind,
            widthUm,
            depthUm,
            wall: { wallId: side.wall.id, fromCornerUm },
            floor: null,
            polygon: at.polygon,
          };
      }
    }
  }
  return null;
}

/** Where a free piece stands: the middle of the room first, then a little off it; turned to lie along the room. */
function onFloor(
  level: Level,
  room: Room,
  piece: StarterPiece,
  depthUm: number,
  standing: readonly Standing[],
): FurnishedPiece | null {
  const widthUm = piece.widthUm ?? 0;
  const xs = room.polygon.map((p) => p.x);
  const ys = room.polygon.map((p) => p.y);
  const corner = roomCorner(room);
  const across = Math.max(...xs) - corner.x;
  const down = Math.max(...ys) - corner.y;
  const turnDeg = across >= down ? 0 : 90;
  // A rug lies under things: nothing is in its way, and it is in the way of nothing.
  const others = piece.kind === "rug" ? [] : standing;
  for (const [fx, fy] of [
    [0.5, 0.5],
    [0.5, 0.35],
    [0.5, 0.65],
    [0.35, 0.5],
    [0.65, 0.5],
    [0.5, 0.2],
    [0.5, 0.8],
    [0.2, 0.5],
    [0.8, 0.5],
    [0.2, 0.2],
    [0.8, 0.2],
    [0.2, 0.8],
    [0.8, 0.8],
  ] as const) {
    const spot = { xUm: Math.round(across * fx), yUm: Math.round(down * fy), turnDeg };
    const on = placeOnFloor(
      { xUm: corner.x + spot.xUm, yUm: corner.y + spot.yUm, turnDeg },
      { widthUm, depthUm },
    );
    if (
      floorProblems(room, on.polygon, others).length === 0 &&
      (piece.kind === "rug" || othersStillFit(level, room, standing, on.polygon))
    )
      return { kind: piece.kind, widthUm, depthUm, wall: null, floor: spot, polygon: on.polygon };
  }
  return null;
}

/**
 * Furnishes a room with the pieces of its kind (or the pieces given), in their order. Nothing is ever put where
 * `placementProblems` or `floorProblems` would find fault with it.
 */
export function furnishRoom(
  level: Level,
  room: Room,
  pieces: readonly StarterPiece[] = ROOM_STARTERS[room.type],
): Furnishing {
  const placed: FurnishedPiece[] = [];
  const left: ShapeKind[] = [];
  // What stands on the floor and is in the way of the next piece (a rug is not; nor is what hangs above).
  const standing: Standing[] = [];
  for (const piece of pieces) {
    const depthUm = piece.depthUm ?? SHAPE_USUAL[piece.kind].depthUm;
    if (piece.where === "above") {
      const below = placed.find((p) => p.kind === piece.over && p.wall !== null);
      const side = below?.wall
        ? placeOnWall(level, room, below.wall.wallId, below.wall.fromCornerUm, {
            widthUm: below.widthUm,
            depthUm,
          })
        : null;
      if (below?.wall && side)
        placed.push({
          kind: piece.kind,
          widthUm: below.widthUm,
          depthUm,
          wall: { ...below.wall },
          floor: null,
          polygon: side.polygon,
        });
      else left.push(piece.kind);
      continue;
    }
    const at =
      piece.where === "wall"
        ? againstWall(level, room, piece, depthUm, standing)
        : onFloor(level, room, piece, depthUm, standing);
    if (!at) {
      left.push(piece.kind);
      continue;
    }
    placed.push(at);
    if (piece.kind !== "rug")
      standing.push({
        polygon: at.polygon,
        at: at.wall ? { ...at.wall, size: { widthUm: at.widthUm, depthUm: at.depthUm } } : null,
      });
  }
  return { placed, left };
}
