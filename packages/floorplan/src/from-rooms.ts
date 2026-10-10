import type { FloorPlan, Room, Wall } from "./generated/floorplan.js";
import { rectangle } from "./geometry.js";

/** One line of a typed room list: a room that is taken as a rectangle. */
export interface RoomListEntry {
  name: string;
  type: Room["type"];
  /** Across the plan (x) and down it (y), in whole micrometres. */
  widthUm: number;
  lengthUm: number;
  /** The size as it was typed or as the drawing states it, kept as text beside the numbers. */
  statedText?: string;
}

export interface RoomListOptions {
  /** The plan's id. */
  id: string;
  /** How thick the walls between and around the rooms are drawn; a whole even number. Default 150 mm. */
  wallThicknessUm?: number;
  /** How wide a row of rooms may get before the next row starts. Default: about one and a half times the side of a square of the rooms' total area. */
  rowWidthUm?: number;
}

export class RoomListError extends Error {
  constructor(
    readonly code: "no_rooms" | "bad_size" | "bad_wall",
    readonly index: number | null,
  ) {
    super(`Room list: ${code}${index === null ? "" : ` (room ${String(index + 1)})`}`);
    this.name = "RoomListError";
  }
}

/** A stretch of an upright or level line that rooms put a wall on, with the rooms that did. */
interface Run {
  from: number;
  to: number;
  rooms: Set<number>;
}

/**
 * A floor plan from a typed list of rooms (PRD M3 "room list form"). It does not know how the rooms lie in the
 * flat: it sets them out side by side in rows, each a rectangle of its stated size, with walls around and
 * between them. That is enough for areas, a first estimate and a 3D view of each room; the true layout is drawn
 * in the editor. Lengths are real from the start, so the plan counts as calibrated.
 */
export function planFromRoomList(entries: readonly RoomListEntry[], options: RoomListOptions): FloorPlan {
  if (entries.length === 0) throw new RoomListError("no_rooms", null);
  const t = options.wallThicknessUm ?? 150_000;
  if (!Number.isInteger(t) || t < 1_000 || t > 2_000_000 || t % 2 !== 0)
    throw new RoomListError("bad_wall", null);
  entries.forEach((entry, index) => {
    for (const side of [entry.widthUm, entry.lengthUm])
      if (!Number.isInteger(side) || side < 1_000 || side > 100_000_000)
        throw new RoomListError("bad_size", index);
  });
  const total = entries.reduce((sum, e) => sum + e.widthUm * e.lengthUm, 0);
  const widest = Math.max(...entries.map((e) => e.widthUm));
  const rowWidth = Math.max(widest, options.rowWidthUm ?? Math.round(Math.sqrt(total) * 1.5));

  const rooms: Room[] = [];
  const lines = { level: new Map<number, Run[]>(), upright: new Map<number, Run[]>() };
  const put = (on: Map<number, Run[]>, at: number, from: number, to: number, room: number): void => {
    on.set(at, [...(on.get(at) ?? []), { from, to, rooms: new Set([room]) }]);
  };
  let x = t;
  let y = t;
  let rowDepth = 0;
  entries.forEach((entry, index) => {
    if (x > t && x + entry.widthUm > t + rowWidth) {
      x = t;
      y += rowDepth + t;
      rowDepth = 0;
    }
    const stated = entry.statedText?.trim();
    rooms.push({
      id: `r${String(index + 1)}`,
      name: entry.name,
      type: entry.type,
      polygon: rectangle(x, y, entry.widthUm, entry.lengthUm),
      ...(stated
        ? { statedDimensions: { text: stated, widthUm: entry.widthUm, heightUm: entry.lengthUm } }
        : {}),
      provenance: { by: "form" },
    });
    const right = x + entry.widthUm;
    const bottom = y + entry.lengthUm;
    // Centre lines half a thickness outside the room, long enough to close the corners.
    put(lines.level, y - t / 2, x - t, right + t, index);
    put(lines.level, bottom + t / 2, x - t, right + t, index);
    put(lines.upright, x - t / 2, y - t, bottom + t, index);
    put(lines.upright, right + t / 2, y - t, bottom + t, index);
    x = right + t;
    rowDepth = Math.max(rowDepth, entry.lengthUm);
  });

  const walls: Wall[] = [];
  const add = (upright: boolean, at: number, run: Run): void => {
    walls.push({
      id: `w${String(walls.length + 1)}`,
      start: upright ? { x: at, y: run.from } : { x: run.from, y: at },
      end: upright ? { x: at, y: run.to } : { x: run.to, y: at },
      thicknessUm: t,
      // A wall that more than one room put there stands between rooms.
      kind: run.rooms.size > 1 ? "internal" : "external",
      provenance: { by: "form" },
    });
  };
  for (const [upright, on] of [
    [false, lines.level],
    [true, lines.upright],
  ] as const) {
    for (const at of [...on.keys()].sort((a, b) => a - b)) {
      const runs = [...(on.get(at) ?? [])].sort((a, b) => a.from - b.from);
      let open: Run | null = null;
      for (const run of runs) {
        // Runs that share more than a corner are one wall.
        if (open && run.from < open.to - t) {
          open.to = Math.max(open.to, run.to);
          for (const room of run.rooms) open.rooms.add(room);
        } else {
          if (open) add(upright, at, open);
          open = { from: run.from, to: run.to, rooms: new Set(run.rooms) };
        }
      }
      if (open) add(upright, at, open);
    }
  }

  return {
    schemaVersion: 1,
    id: options.id,
    units: "um",
    source: { kind: "form" },
    scale: { status: "calibrated" },
    levels: [{ walls, rooms, openings: [], fixtures: [] }],
    verification: { status: "draft" },
  };
}
