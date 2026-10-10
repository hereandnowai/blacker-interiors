/** Designs as the API gives them (PRD M4; Phase 3 S6). Lengths and areas are text, in the workspace's own unit. */
export type DesignStatus = "draft" | "in_review" | "approved";
export type DesignStep = "save" | "submit" | "delete" | "approve" | "send_back" | "reopen";

export interface DesignSummary {
  id: string;
  name: string;
  style: string | null;
  budgetTier: string;
  status: DesignStatus;
  version: number;
  roomCount: number;
  itemCount: number;
  updatedAt: string;
}

export interface DesignList {
  project: { id: string; name: string };
  canWrite: boolean;
  plans: { id: string; name: string; status: string; roomCount: number }[];
  items: DesignSummary[];
}

export interface DesignItem {
  catalogItemId: string | null;
  catalogItemName: string | null;
  description: string;
  width: string | null;
  height: string | null;
  depth: string | null;
  quantity: string;
}

export interface DesignRoom {
  roomKey: string | null;
  name: string;
  type: string;
  area: string | null;
  finishes: string | null;
  lighting: string | null;
  ceiling: string | null;
  flooring: string | null;
  walls: string | null;
  notes: string | null;
  items: DesignItem[];
}

export interface DesignView extends DesignSummary {
  project: { id: string; name: string };
  styles: { key: string; palette: string[] }[];
  budgetTiers: string[];
  areaUnit: "sqft" | "sqm";
  lengthUnit: "mm" | "cm" | "m" | "in" | "ft";
  plan: { id: string; name: string; verified: boolean } | null;
  palette: string[];
  brief: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  rooms: DesignRoom[];
  steps: DesignStep[];
}

export const DESIGN_STATUS_TONE = { draft: "warn", in_review: "neutral", approved: "good" } as const;
export const ROOM_ASPECTS = ["finishes", "lighting", "ceiling", "flooring", "walls"] as const;
export const DESIGN_ROOMS_MAX = 60;
export const DESIGN_ITEMS_MAX = 60;
export const PALETTE_MAX = 8;

/** What the API says is wrong with a line of a room. */
export interface DesignProblem {
  room: number;
  item: number;
  field: string;
  code: string;
}

/** What a form of a design gets back when it was refused: a key under `designs.errors`, and the lines at fault. */
export interface DesignFormState {
  error?: string;
  problems?: DesignProblem[];
}

/** The errors a design's small forms (start, review steps) can come back with. */
export const DESIGN_STEP_ERRORS = [
  "generic",
  "name",
  "note",
  "no_such_plan",
  "design_empty",
  "design_wrong_state",
  "plan_not_verified",
  "design_nothing_to_estimate",
] as const;
