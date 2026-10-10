import { floorPlanSchema, type FloorPlan, type Level, type Room } from "./generated/floorplan.js";
import { areaUm2 } from "./geometry.js";
import { levelProblems, type LevelProblem } from "./walls.js";

/** The version of the schema this package writes. */
export const FLOOR_PLAN_SCHEMA_VERSION = 1;

export class FloorPlanError extends Error {
  constructor(
    readonly code: "not_a_plan" | "unknown_version" | "invalid",
    message: string,
    readonly problems: readonly LevelProblem[] = [],
  ) {
    super(message);
    this.name = "FloorPlanError";
  }
}

/**
 * Reads a floor plan from data that came from outside (the database, a file, an AI answer that was converted):
 * brings an older version up to this one, checks it against the schema, and checks what the schema cannot say
 * (`levelProblems`). Throws `FloorPlanError` with what is wrong; never gives back a plan it would not write.
 */
export function readFloorPlan(data: unknown): FloorPlan {
  const version =
    typeof data === "object" && data !== null
      ? (data as { schemaVersion?: unknown }).schemaVersion
      : undefined;
  if (typeof version !== "number" || !Number.isInteger(version))
    throw new FloorPlanError("not_a_plan", "This is not a floor plan: it does not say its schema version");
  // Version 1 is the first: there is nothing older to bring up yet. A later version adds its step here.
  if (version !== FLOOR_PLAN_SCHEMA_VERSION)
    throw new FloorPlanError("unknown_version", `Floor plan schema version ${String(version)} is not known`);
  const parsed = floorPlanSchema.safeParse(data);
  if (!parsed.success)
    throw new FloorPlanError(
      "invalid",
      `The floor plan does not match the schema: ${parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
    );
  const problems = parsed.data.levels.flatMap((level) => levelProblems(level));
  if (problems.length > 0)
    throw new FloorPlanError(
      "invalid",
      `The floor plan cannot be drawn: ${problems
        .slice(0, 5)
        .map((p) => `${p.code} (${p.id})`)
        .join(", ")}`,
      problems,
    );
  return parsed.data;
}

/** A room's area in square micrometres, from its outline. Never taken from what the drawing states. */
export function roomAreaUm2(room: Pick<Room, "polygon">): bigint {
  return areaUm2(room.polygon);
}

/** The rooms of a floor added up, in square micrometres: the carpet area, without the walls. */
export function levelAreaUm2(level: Pick<Level, "rooms">): bigint {
  return level.rooms.reduce((sum, room) => sum + roomAreaUm2(room), 0n);
}

/**
 * Whether a plan may feed an estimate or a deck (ADR-0005): only one a person has checked. What AI read and
 * nobody verified is refused, and so is a draft.
 */
export function isVerified(plan: Pick<FloorPlan, "verification">): boolean {
  return plan.verification.status === "verified";
}
