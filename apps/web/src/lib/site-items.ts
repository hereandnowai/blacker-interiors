/** Snags and issues as the API returns them (`GET /projects/:id/site-items`, `GET /site-items/:id`). */
export const SITE_ITEM_KINDS = ["snag", "issue"] as const;
export type SiteItemKind = (typeof SITE_ITEM_KINDS)[number];
export const SITE_ITEM_STATUSES = ["open", "fixed", "closed"] as const;
export type SiteItemStatus = (typeof SITE_ITEM_STATUSES)[number];
export const SITE_ITEM_PRIORITIES = ["low", "normal", "high"] as const;
export const SITE_ITEM_TONE: Record<SiteItemStatus, "neutral" | "good" | "warn" | "bad"> = {
  open: "warn",
  fixed: "neutral",
  closed: "good",
};

export interface SiteItemSummary {
  id: string;
  project: { id: string; name: string };
  kind: SiteItemKind;
  number: number;
  title: string;
  details: string | null;
  location: string | null;
  priority: (typeof SITE_ITEM_PRIORITIES)[number];
  assignedTo: string | null;
  dueOn: string | null;
  status: SiteItemStatus;
  late: boolean;
  raisedBy: string | null;
  raisedAt: string;
  fixedBy: string | null;
  fixedAt: string | null;
  fixNote: string | null;
  closedBy: string | null;
  closedAt: string | null;
  closeNote: string | null;
  reopenReason: string | null;
  actions: ("edit" | "photo" | "fix" | "close" | "reopen")[];
}

export interface SiteItem extends SiteItemSummary {
  photos: { id: string; fileName: string; contentType: string; bytes: number; uploadedAt: string }[];
}

export interface SiteItemList {
  project: { id: string; name: string };
  today: string;
  timezone: string;
  counts: Record<SiteItemKind, Record<SiteItemStatus, number>>;
  items: (SiteItemSummary & { photoCount: number })[];
  canRaise: boolean;
}
