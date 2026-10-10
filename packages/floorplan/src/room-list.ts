import { roomSchema, type Room } from "./generated/floorplan.js";
import type { RoomListEntry } from "./from-rooms.js";
import { parseLength, type LengthUnit } from "./units.js";

/** The kinds of room a plan knows, in the schema's own order. */
export const ROOM_TYPES: readonly Room["type"][] = roomSchema.shape.type.options;

/** One line of the room list as it is typed: everything is text. */
export interface RoomListRow {
  name: string;
  type: string;
  width: string;
  length: string;
}

export interface RoomListProblem {
  /** Which line, counted from nothing, among the lines as they were given. */
  index: number;
  field: "name" | "type" | "width" | "length";
  code: "missing" | "too_long" | "unknown_type" | "not_a_length" | "too_small" | "too_large";
}

/** A room is at least ten centimetres and at most a hundred metres along a side. */
const SIDE_MIN_UM = 100_000;
const SIDE_MAX_UM = 100_000_000;

/**
 * Reads a typed room list (PRD M3 "room list form"): each line a name, a kind of room and two lengths, written
 * the way plans write them (10'0", 9'4.5", 3.2 m) or as bare numbers in the workspace's own unit. A line that is
 * empty altogether is passed over. What cannot be read is named line by line and field by field, and then no
 * rooms are given back: a list is taken whole or not at all.
 */
export function readRoomList(
  rows: readonly RoomListRow[],
  bareUnit?: LengthUnit,
): { entries: RoomListEntry[]; problems: RoomListProblem[] } {
  const entries: RoomListEntry[] = [];
  const problems: RoomListProblem[] = [];
  rows.forEach((row, index) => {
    const name = row.name.trim();
    const width = row.width.trim();
    const length = row.length.trim();
    if (name === "" && width === "" && length === "") return;
    if (name === "") problems.push({ index, field: "name", code: "missing" });
    else if (name.length > 120) problems.push({ index, field: "name", code: "too_long" });
    const type = ROOM_TYPES.find((known) => known === row.type);
    if (!type) problems.push({ index, field: "type", code: "unknown_type" });
    const side = (field: "width" | "length", text: string): number | null => {
      if (text === "") {
        problems.push({ index, field, code: "missing" });
        return null;
      }
      const um = text.length > 40 ? null : parseLength(text, bareUnit);
      if (um === null) problems.push({ index, field, code: "not_a_length" });
      else if (um < SIDE_MIN_UM) problems.push({ index, field, code: "too_small" });
      else if (um > SIDE_MAX_UM) problems.push({ index, field, code: "too_large" });
      else return um;
      return null;
    };
    const widthUm = side("width", width);
    const lengthUm = side("length", length);
    if (name !== "" && name.length <= 120 && type && widthUm !== null && lengthUm !== null)
      entries.push({ name, type, widthUm, lengthUm, statedText: `${width} x ${length}` });
  });
  return problems.length > 0 ? { entries: [], problems } : { entries, problems };
}
