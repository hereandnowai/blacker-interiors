/** Change requests and visits as the API returns them. */
export const CHANGE_REQUEST_SOURCES = ["client", "site", "design"] as const;

export interface ChangeRequest {
  id: string;
  number: number;
  title: string;
  details: string | null;
  askedBy: (typeof CHANGE_REQUEST_SOURCES)[number];
  status: "open" | "converted" | "declined";
  changeOrder: { id: string; contractId: string; number: string; status: string } | null;
  declineReason: string | null;
  raisedBy: string | null;
  raisedAt: string;
  decidedBy: string | null;
  actions: ("convert" | "decline" | "reopen")[];
}

export interface ChangeRequestList {
  project: { id: string; name: string };
  items: ChangeRequest[];
  contracts: { id: string; number: string }[];
}

export interface SiteVisit {
  id: string;
  visitOn: string;
  visitTime: string | null;
  visitors: string;
  purpose: string;
  status: "planned" | "done" | "cancelled";
  outcome: string | null;
  enteredBy: string | null;
  actions: ("edit" | "done" | "cancel")[];
}

export interface SiteVisitList {
  project: { id: string; name: string };
  today: string;
  items: SiteVisit[];
  canAdd: boolean;
}

export const CHANGE_REQUEST_ERRORS = [
  "title",
  "reason",
  "id_taken",
  "change_request_decided",
  "change_request_not_declined",
  "generic",
] as const;
export const VISIT_ERRORS = [
  "date",
  "time",
  "visitors",
  "purpose",
  "outcome",
  "id_taken",
  "visit_not_planned",
  "generic",
] as const;
