/** Floor plans as the API gives them (PRD M3; Phase 3 S3). Areas are text, exact, in the workspace's own unit. */
export type PlanStatus = "draft" | "ai_unverified" | "verified";
export type PlanSource = "image" | "pdf" | "dxf" | "manual" | "form";
export type PlanAction = "edit" | "edit_rooms" | "picture" | "verify" | "unverify" | "delete";
export type LengthUnitCode = "mm" | "cm" | "m" | "in" | "ft";

export interface PlanSummary {
  id: string;
  name: string;
  sourceKind: PlanSource;
  status: PlanStatus;
  roomCount: number;
  area: string;
  updatedAt: string;
}

interface PlanSetting {
  project: { id: string; name: string };
  areaUnit: "sqft" | "sqm";
  /** The unit a bare number in the room list is read in. */
  lengthUnit: LengthUnitCode;
  roomTypes: string[];
}

export interface PlanList extends PlanSetting {
  canWrite: boolean;
  items: PlanSummary[];
  /** What the project's client gave on the public plan page, to start a plan from; none for most projects. */
  visit?: {
    rows: PlanRoomRow[];
    from: "ai" | "typed" | null;
    bareUnit: LengthUnitCode;
    picture: boolean;
  } | null;
}

export interface PlanView extends PlanSummary, PlanSetting {
  verifiedBy: string | null;
  verifiedAt: string | null;
  rooms: { key: string; name: string; type: string; area: string; stated: string | null }[];
  /** The picture the plan is traced over, if one was added. */
  picture: { id: string; fileName: string } | null;
  /** The plan's document, in the shape of `@designos/floorplan`. */
  data: unknown;
  actions: PlanAction[];
}

export const PLAN_STATUS_TONE = { draft: "warn", ai_unverified: "warn", verified: "good" } as const;

/** One line of the room list as the form has it. */
export interface PlanRoomRow {
  name: string;
  type: string;
  width: string;
  length: string;
}

/** What the API says is wrong with a line of the list. */
export interface PlanRoomProblem {
  index: number;
  field: "name" | "type" | "width" | "length";
  code: string;
}

/** What the room list form gets back when it was refused: a key under `plans.errors`, and the lines at fault. */
export interface PlanFormState {
  error?: string;
  problems?: PlanRoomProblem[];
}

/** How many lines the list offers to start with, how many are added at a time, and how many it takes. */
export const PLAN_ROWS_START = 8;
export const PLAN_ROWS_STEP = 4;
export const PLAN_ROWS_MAX = 60;

/** The errors a plan's small forms (verify, remove) can come back with. */
export const PLAN_STEP_ERRORS = [
  "generic",
  "plan_empty",
  "plan_in_use",
  "file",
  "file_kind",
  "too_large",
  "storage_unavailable",
] as const;
/** The largest picture that is taken, as the API has it. */
export const PLAN_PICTURE_MAX_BYTES = 10_000_000;

/**
 * The room list of a plan that was typed, as it was typed: "10'0\" x 12'0\"" is the two lengths with " x "
 * between them. A size that does not split in two stays in the width, for the person to put right.
 */
export function rowsOf(plan: Pick<PlanView, "rooms">): PlanRoomRow[] {
  return plan.rooms.map((room) => {
    const parts = (room.stated ?? "").split(" x ");
    return {
      name: room.name,
      type: room.type,
      width: parts.length === 2 ? (parts[0] ?? "") : (room.stated ?? ""),
      length: parts.length === 2 ? (parts[1] ?? "") : "",
    };
  });
}
