import type { SiteItemStatus } from "@/lib/site-items";

/** Inspections as the API returns them (`GET /projects/:id/inspections`, `GET /inspections/:id`). */
export const INSPECTION_RESULTS = ["pass", "fail", "na"] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];

export interface InspectionSummary {
  id: string;
  title: string;
  inspectedOn: string;
  status: "open" | "done";
  counts: { pass: number; fail: number; na: number; open: number };
  startedBy: string | null;
}

export interface Inspection extends InspectionSummary {
  project: { id: string; name: string };
  notes: string | null;
  doneBy: string | null;
  doneAt: string | null;
  points: {
    id: string;
    point: string;
    result: InspectionResult | null;
    note: string | null;
    snag: { id: string; number: number; status: SiteItemStatus } | null;
    canRaiseSnag: boolean;
  }[];
  actions: ("answer" | "done" | "reopen" | "delete")[];
}

export interface InspectionList {
  project: { id: string; name: string };
  today: string;
  items: InspectionSummary[];
  canStart: boolean;
}

export interface InspectionTemplates {
  /** `id` is "starter" for the checklist that comes with the program; its name is then null. */
  items: { id: string; name: string | null; pointCount: number; points: string[] }[];
  canManage: boolean;
}

/** What the forms of an inspection can be refused with: keys under `inspections.errors`. */
export const INSPECTION_ERRORS = [
  "template",
  "date",
  "name",
  "points",
  "points_many",
  "template_name_taken",
  "no_such_template",
  "day_in_future",
  "id_taken",
  "inspection_done",
  "inspection_open",
  "inspection_in_use",
  "points_unanswered",
  "point_not_failed",
  "point_has_snag",
  "no_such_point",
  "generic",
] as const;
