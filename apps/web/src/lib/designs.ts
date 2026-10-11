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
  /** Where it stands: the wall's key in the floor plan and how far from the room's corner. */
  wallKey: string | null;
  fromCorner: string | null;
  /** Or free on the floor: its middle across and down from the room's corner, and its turn in degrees. */
  floor: { x: string; y: string; turn: number } | null;
  /** How it is built in 3D; how far its foot is from the floor (null: what is usual for its kind); its colour. */
  kind: DesignItemKind;
  fromFloor: string | null;
  finish: string | null;
  /** Its outline on the floor and its height, in micrometres, when it stands somewhere and has a size. */
  footprint: { points: { x: number; y: number }[]; heightUm: number | null } | null;
  /** What is wrong with where it stands, as keys under `designs.problems`. */
  problems: string[];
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
  /** The walls of the room in the floor plan that a module can stand against. */
  planWalls: { key: string; facing: WallFacing | null }[];
  items: DesignItem[];
}

export type WallFacing = "top" | "right" | "bottom" | "left";
/**
 * What a wall of a room is called: top, right, bottom or left as the drawing shows it, when the room has only
 * one wall on that side; null for a slanted wall or one of several on a side, which is called by its number.
 */
export function sideOfWall(walls: DesignRoom["planWalls"], key: string): WallFacing | null {
  const facing = walls.find((w) => w.key === key)?.facing ?? null;
  return facing && walls.filter((w) => w.facing === facing).length === 1 ? facing : null;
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
  /** The client's side: whether the design is shown to them in the portal, and their last answer. */
  client: {
    shared: boolean;
    sharedAt: string | null;
    decision: "approved" | "changes_requested" | null;
    decidedAt: string | null;
    decisionVersion: number | null;
    note: string | null;
    canShare: boolean;
    canUnshare: boolean;
  };
  rooms: DesignRoom[];
  pictures: DesignPicture[];
  steps: DesignStep[];
}

/** A photo-like render of a design, and what became of it. */
export interface DesignRender {
  id: string;
  title: string;
  quality: "draft" | "final";
  status: "waiting" | "rendering" | "done" | "failed";
  error: string | null;
  pictureId: string | null;
  seconds: number | null;
  createdAt: string;
}
export interface DesignRenders {
  /** Whether this server renders at all, and whether the reader may ask for a render of this design now. */
  enabled: boolean;
  canRender: boolean;
  items: DesignRender[];
}
/** Where the eye is in the 3D view and what it looks at, in the scene's own metres, and the room it is in. */
export interface ViewEye {
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  fovDeg: number;
  roomId: string;
}
export const RENDER_ERRORS = [
  "generic",
  "render_off",
  "render_allowance",
  "render_timeout",
  "render_failed",
  "render_lost",
  "design_moved_on",
  "design_wrong_state",
  "too_many_pictures",
  "queue_unavailable",
] as const;

/** A line of a design as the furnishing screen works with it: its sizes and its place in whole micrometres. */
export interface FurnishLine {
  room: number;
  item: number;
  roomKey: string;
  roomName: string;
  description: string;
  wallKey: string | null;
  fromCornerUm: number | null;
  /** On the floor instead: its middle from the room's corner, and its turn. */
  floor: { xUm: number; yUm: number; turnDeg: number } | null;
  widthUm: number | null;
  depthUm: number | null;
  heightUm: number | null;
  floorUm: number | null;
  kind: DesignItemKind;
  finish: string | null;
}
export interface Furnishing {
  plan: unknown;
  lengthUnit: "mm" | "cm" | "m" | "in" | "ft";
  canPlace: boolean;
  lines: FurnishLine[];
}

/** A catalogue item as a line of a design picks it: its name, and how it is built and how large it usually is. */
export interface DesignCatalogueItem {
  id: string;
  name: string;
  shapeKind?: string | null;
  usualWidthMm?: string | null;
  usualDepthMm?: string | null;
  usualHeightMm?: string | null;
}

/** What a line can be built like in the 3D view (the API's `DESIGN_ITEM_KINDS`). */
export const DESIGN_ITEM_KINDS = [
  "box",
  "wardrobe",
  "loft",
  "base_unit",
  "wall_unit",
  "tall_unit",
  "tv_unit",
  "shoe_rack",
  "crockery_unit",
  "study_table",
  "cot",
  "panel",
  "sofa",
  "table",
  "chair",
  "rug",
] as const;
export type DesignItemKind = (typeof DESIGN_ITEM_KINDS)[number];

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
/** A picture of a design: a render of a room, called what its page of the deck is called. */
export interface DesignPicture {
  id: string;
  title: string;
  fileName: string;
  inDeck: boolean;
  source: "upload" | "view" | "render";
}
/** The largest picture that is taken, as for every file that is sent (`UPLOAD_MAX_BYTES`). */
export const DESIGN_PICTURE_MAX_BYTES = 10_000_000;
export const DESIGN_PICTURES_MAX = 40;
/** What a change to a design's pictures came to: done, refused with a reason, or the session has ended. */
export interface DesignPicturesResult {
  ok: boolean;
  problem?: string;
  signIn?: boolean;
}
export const DESIGN_PICTURE_ERRORS = [
  "generic",
  "file_kind",
  "file_missing",
  "too_large",
  "too_many_pictures",
  "pictures_changed",
  "design_wrong_state",
  "storage_unavailable",
  "title",
] as const;

export const DESIGN_STEP_ERRORS = [
  "generic",
  "name",
  "note",
  "no_such_plan",
  "design_empty",
  "design_wrong_state",
  "plan_not_verified",
  "design_nothing_to_estimate",
  "furnish_needs_plan",
  "plan_empty",
] as const;
