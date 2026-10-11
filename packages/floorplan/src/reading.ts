import { planReadingSchema, type PlanReading } from "./generated/plan-reading.js";
import { ROOM_TYPES, readRoomList, type RoomListRow } from "./room-list.js";
import type { LengthUnit } from "./units.js";

/**
 * What AI read from a floor plan's picture, made ready for a person to check (PRD 7.5: staff verification is
 * mandatory before a firm deck, a BOQ or a quote). The answer becomes the same typed room list a person would
 * fill in by hand, and every line that deserves a second look is marked: the model said it was not sure, a size
 * is missing, or a size cannot be read as a length.
 */
export interface CheckedReading {
  /** The room list, ready for the room list form. */
  rows: RoomListRow[];
  /** Which lines (counted from nothing) a person should look at before anything else. */
  unsure: number[];
  /** The unit bare numbers are read in: the drawing's own if it showed one, otherwise the workspace's. */
  bareUnit: LengthUnit;
}

/** The answer as the schema wants it, or null when it is not that. */
export function parsePlanReading(answer: unknown): PlanReading | null {
  const parsed = planReadingSchema.safeParse(answer);
  return parsed.success ? parsed.data : null;
}

export function checkReading(reading: PlanReading, workspaceUnit: LengthUnit): CheckedReading {
  const bareUnit: LengthUnit = reading.unit && reading.unit !== "unknown" ? reading.unit : workspaceUnit;
  const rows: RoomListRow[] = reading.rooms.map((room) => ({
    name: room.name.trim(),
    type: ROOM_TYPES.includes(room.type) ? room.type : "other",
    width: room.width?.trim() ?? "",
    length: room.length?.trim() ?? "",
  }));
  const unsure = new Set<number>();
  reading.rooms.forEach((room, index) => {
    if (!room.sure || !room.width || !room.length) unsure.add(index);
  });
  // Each line is read on its own, so that one bad size marks its own line and not the whole list.
  rows.forEach((row, index) => {
    if (readRoomList([row], bareUnit).problems.length > 0) unsure.add(index);
  });
  return { rows, unsure: [...unsure].sort((a, b) => a - b), bareUnit };
}
