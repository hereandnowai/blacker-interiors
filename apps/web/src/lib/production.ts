/**
 * Production orders as the API returns them (`GET /production-orders`, `GET /production-orders/:id`). The cut
 * list's totals were worked out by the engine on the server.
 */
export const PRODUCTION_WORK_STAGES = [
  "cutting",
  "edge_banding",
  "assembly",
  "quality_check",
  "dispatch",
] as const;
export const PRODUCTION_STAGES = ["planned", ...PRODUCTION_WORK_STAGES, "dispatched", "cancelled"] as const;
export type ProductionStage = (typeof PRODUCTION_STAGES)[number];
export const PRODUCTION_STAGE_TONE: Record<ProductionStage, "neutral" | "good" | "warn" | "bad"> = {
  planned: "neutral",
  cutting: "warn",
  edge_banding: "warn",
  assembly: "warn",
  quality_check: "warn",
  dispatch: "warn",
  dispatched: "good",
  cancelled: "bad",
};

export interface ProductionSummary {
  id: string;
  number: string;
  title: string;
  stage: ProductionStage;
  project: { id: string; name: string };
  client: string | null;
  dueOn: string | null;
  createdAt: string;
  dispatchedAt: string | null;
}

export interface CutListPart {
  id?: string;
  part: string;
  /** Millimetres, as text. */
  lengthMm: string;
  widthMm: string;
  thicknessMm: string;
  quantity: number;
  material: string;
  /** How many of the two long edges, and of the two short ones, are banded. */
  bandLong: number;
  bandShort: number;
}

export interface ProductionOrder extends ProductionSummary {
  timezone: string;
  notes: string | null;
  items: { id: string; description: string; quantity: string; unit: string }[];
  payment: { contractId: string; contractNumber: string; line: number; label: string } | null;
  next: ProductionStage | null;
  previous: ProductionStage | null;
  cancelReason: string | null;
  history: {
    from: ProductionStage;
    to: ProductionStage;
    note: string | null;
    at: string;
    by: string | null;
  }[];
  cutList: {
    parts: CutListPart[];
    totals: {
      boards: { material: string; thicknessMm: string; pieces: number; areaSqM: string; bandM: string }[];
      pieces: number;
      areaSqM: string;
      bandM: string;
    };
  };
  materials: { catalogItemId: string; name: string; unit: string; quantity: string }[];
  actions: ("edit" | "delete" | "advance" | "back" | "cancel" | "cut_list" | "issue")[];
}

/** What a production order of a project can name: its signed contracts and the lines of their schedules. */
export interface ProductionOptions {
  contracts: {
    id: string;
    number: string;
    title: string | null;
    lines: { index: number; label: string; percent: string }[];
  }[];
}

/** How many empty rows the forms offer beyond the ones that are filled in. */
export const PRODUCTION_SPARE_ITEMS = 3;
export const CUT_LIST_SPARE_PARTS = 5;
/** What the cut list's file can be at most, as the API takes it. */
export const CUT_LIST_FILE_BYTES = 200_000;
