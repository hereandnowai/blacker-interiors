import type { FloorPlan, Level, Opening, Pt, Room, Wall } from "./generated/floorplan.js";
import { normalise } from "./geometry.js";
import { wallLengthUm } from "./walls.js";

/**
 * Changing a plan, one step at a time (PRD M3 "2D editor"; Phase 3 S4). Every function takes a plan and gives a
 * new one; none changes what it was given, so an editor can keep the plans before for "undo". They do not check
 * the result: `readFloorPlan` and `levelProblems` say whether a plan can be kept.
 *
 * In a plan that is drawn, the walls follow the rooms: `wallsFromRooms` puts one wall along every side of every
 * room, under an id made from the room's id and the side's number, so that a door stays in its wall while its
 * room is moved or reshaped.
 */
const EMPTY: Level = { walls: [], rooms: [], openings: [], fixtures: [] };
const levelOf = (plan: FloorPlan): Level => plan.levels[0] ?? EMPTY;
const withLevel = (plan: FloorPlan, change: (level: Level) => Level): FloorPlan => ({
  ...plan,
  levels: [change(levelOf(plan))],
});

/** The first id of the form `r1`, `r2`, ... that nothing has yet. */
export function nextId(prefix: string, taken: readonly string[]): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${prefix}${String(n)}`)) n += 1;
  return `${prefix}${String(n)}`;
}

/** The id of the wall along a side of a room: the room's id and the side's number, counted from nothing. */
export const wallIdOf = (roomId: string, side: number): string => `${roomId}.${String(side)}`;

export interface RoomDraft {
  name: string;
  type: Room["type"];
  polygon: Pt[];
}

/** Adds a room that a person drew or typed. Its outline is tidied (clockwise, from its top left point). */
export function addRoom(plan: FloorPlan, draft: RoomDraft): { plan: FloorPlan; id: string } {
  const id = nextId(
    "r",
    levelOf(plan).rooms.map((room) => room.id),
  );
  const room: Room = {
    id,
    name: draft.name,
    type: draft.type,
    polygon: normalise(draft.polygon),
    provenance: { by: "manual" },
  };
  return { plan: withLevel(plan, (level) => ({ ...level, rooms: [...level.rooms, room] })), id };
}

/** Changes a room's name, kind or outline. A room that is not there leaves the plan as it is. */
export function changeRoom(plan: FloorPlan, id: string, patch: Partial<RoomDraft>): FloorPlan {
  return withLevel(plan, (level) => ({
    ...level,
    rooms: level.rooms.map((room) =>
      room.id === id
        ? {
            ...room,
            ...(patch.name === undefined ? {} : { name: patch.name }),
            ...(patch.type === undefined ? {} : { type: patch.type }),
            ...(patch.polygon === undefined ? {} : { polygon: normalise(patch.polygon) }),
          }
        : room,
    ),
  }));
}

/** Takes a room away, with the walls along its sides and what was in them. */
export function removeRoom(plan: FloorPlan, id: string): FloorPlan {
  return withLevel(plan, (level) => {
    const gone = new Set(level.walls.filter((wall) => wall.id.startsWith(`${id}.`)).map((wall) => wall.id));
    return {
      ...level,
      rooms: level.rooms.filter((room) => room.id !== id),
      walls: level.walls.filter((wall) => !gone.has(wall.id)),
      openings: level.openings.filter((opening) => !gone.has(opening.wallId)),
    };
  });
}

/** Moves a room as it is, by so much across and down. */
export function moveRoom(plan: FloorPlan, id: string, dx: number, dy: number): FloorPlan {
  const room = levelOf(plan).rooms.find((r) => r.id === id);
  if (!room) return plan;
  return changeRoom(plan, id, { polygon: room.polygon.map((p) => ({ x: p.x + dx, y: p.y + dy })) });
}

/** An upright rectangle: its top left corner, how wide it is and how long. */
export interface Box {
  x: number;
  y: number;
  widthUm: number;
  lengthUm: number;
}

/** A room as a box, when its outline is an upright rectangle; null for any other shape. */
export function boxOf(room: Pick<Room, "polygon">): Box | null {
  const p = normalise(room.polygon);
  const [a, b, c, d] = p;
  if (p.length !== 4 || !a || !b || !c || !d) return null;
  if (a.y !== b.y || b.x !== c.x || c.y !== d.y || d.x !== a.x) return null;
  return { x: a.x, y: a.y, widthUm: b.x - a.x, lengthUm: d.y - a.y };
}

/** Makes a room the upright rectangle that is given. */
export function setBox(plan: FloorPlan, id: string, box: Box): FloorPlan {
  return changeRoom(plan, id, {
    polygon: [
      { x: box.x, y: box.y },
      { x: box.x + box.widthUm, y: box.y },
      { x: box.x + box.widthUm, y: box.y + box.lengthUm },
      { x: box.x, y: box.y + box.lengthUm },
    ],
  });
}

/**
 * Puts one wall along every side of every room, half a thickness outside it and long enough to close the
 * corners, and takes away the walls that were there. A wall keeps its id while its room has that side, so what
 * was in it stays; an opening whose wall is gone, or that no longer fits in its wall, is taken away too. A plan
 * that was typed as a list is from now on a plan that is drawn.
 */
export function wallsFromRooms(plan: FloorPlan, thicknessUm = 150_000): FloorPlan {
  const level = levelOf(plan);
  const walls: Wall[] = [];
  for (const room of level.rooms) {
    const outline = normalise(room.polygon);
    outline.forEach((p, side) => {
      const q = outline[(side + 1) % outline.length] ?? p;
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      if (length === 0) return;
      const along = { x: (q.x - p.x) / length, y: (q.y - p.y) / length };
      // Clockwise on a picture, the outside of the room is to the left of each side.
      const out = { x: along.y, y: 0 - along.x };
      const end = (corner: Pt, by: number): Pt => ({
        x: Math.round(corner.x + (out.x * thicknessUm) / 2 + along.x * by),
        y: Math.round(corner.y + (out.y * thicknessUm) / 2 + along.y * by),
      });
      walls.push({
        id: wallIdOf(room.id, side),
        start: end(p, -thicknessUm),
        end: end(q, thicknessUm),
        thicknessUm,
        kind: "internal",
        provenance: { by: "manual" },
      });
    });
  }
  const lengths = new Map(walls.map((wall) => [wall.id, wallLengthUm(wall)]));
  return {
    ...plan,
    source: plan.source.kind === "form" ? { ...plan.source, kind: "manual" } : plan.source,
    levels: [
      {
        ...level,
        walls,
        openings: level.openings.filter(
          (opening) => opening.offsetUm + opening.widthUm <= (lengths.get(opening.wallId) ?? -1),
        ),
      },
    ],
  };
}

export interface OpeningDraft {
  wallId: string;
  kind: Opening["kind"];
  offsetUm: number;
  widthUm: number;
}

/** Puts a door, a window, an arch or a sliding door into a wall. */
export function addOpening(plan: FloorPlan, draft: OpeningDraft): { plan: FloorPlan; id: string } {
  const id = nextId(
    "o",
    levelOf(plan).openings.map((opening) => opening.id),
  );
  const opening: Opening = { id, ...draft, provenance: { by: "manual" } };
  return { plan: withLevel(plan, (level) => ({ ...level, openings: [...level.openings, opening] })), id };
}

/** Changes where an opening is, how wide it is or what it is. */
export function changeOpening(plan: FloorPlan, id: string, patch: Partial<OpeningDraft>): FloorPlan {
  return withLevel(plan, (level) => ({
    ...level,
    openings: level.openings.map((opening) => (opening.id === id ? { ...opening, ...patch } : opening)),
  }));
}

export function removeOpening(plan: FloorPlan, id: string): FloorPlan {
  return withLevel(plan, (level) => ({
    ...level,
    openings: level.openings.filter((opening) => opening.id !== id),
  }));
}

/**
 * Makes the whole plan larger or smaller by a factor: every point and every length along a wall. The thickness
 * of the walls stays, being a real measure and not one taken from the picture.
 */
export function rescale(plan: FloorPlan, factor: number): FloorPlan {
  if (!(factor > 0) || !Number.isFinite(factor))
    throw new RangeError("a plan is rescaled by a factor above nothing");
  const pt = (p: Pt): Pt => ({ x: Math.round(p.x * factor), y: Math.round(p.y * factor) });
  return withLevel(plan, (level) => ({
    walls: level.walls.map((wall) => ({ ...wall, start: pt(wall.start), end: pt(wall.end) })),
    rooms: level.rooms.map((room) => ({ ...room, polygon: room.polygon.map(pt) })),
    openings: level.openings.map((opening) => ({
      ...opening,
      offsetUm: Math.round(opening.offsetUm * factor),
      widthUm: Math.max(1_000, Math.round(opening.widthUm * factor)),
    })),
    fixtures: level.fixtures.map((fixture) => ({ ...fixture, polygon: fixture.polygon.map(pt) })),
  }));
}

/**
 * Sets the scale of a traced plan from one known measurement (PRD M3): the stretch between two points of the
 * plan is said to be so long in the flat, and everything is made larger or smaller to fit. The picture under
 * the plan is scaled with it.
 */
export function calibratePlan(plan: FloorPlan, a: Pt, b: Pt, realLengthUm: number): FloorPlan {
  const drawn = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(drawn > 0) || !Number.isInteger(realLengthUm) || realLengthUm <= 0)
    throw new RangeError("a scale needs two different points and a length above nothing");
  const factor = realLengthUm / drawn;
  const before = plan.scale.umPerPixel;
  return {
    ...rescale(plan, factor),
    scale: {
      status: "calibrated",
      ...(before === undefined
        ? {}
        : { umPerPixel: before * factor, calibratedFrom: { pixelLength: drawn / before, realLengthUm } }),
    },
  };
}
