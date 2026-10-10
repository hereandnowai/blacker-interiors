import "server-only";

export const ACTIVITY_KINDS = ["call", "note", "meeting", "site_visit", "whatsapp", "email"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface Activity {
  id: string;
  /** An activity sits on a lead, on a project, or on both (the history a converted lead shares with its project). */
  leadId: string | null;
  projectId: string | null;
  kind: ActivityKind;
  summary: string | null;
  dueAt: string | null;
  doneAt: string | null;
  assignee: { userId: string; name: string | null; email: string } | null;
  location: { text: string | null; latitude: number | null; longitude: number | null } | null;
  by: { name: string | null; email: string } | null;
  createdBy: string | null;
  createdAt: string;
}

export interface ActivityList {
  items: Activity[];
  /** The workspace's time zone: due times are typed and shown on its clock. */
  timezone: string;
}

export interface FollowUp extends Activity {
  dueAt: string;
  lead: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  bucket: "overdue" | "today" | "later";
}

export interface FollowUpList {
  items: FollowUp[];
  timezone: string;
}

/** What the API says about maps for this workspace (`GET /map/config`). */
export interface MapConfig {
  enabled: boolean;
  attribution: string;
  maxZoom: number;
  center: { latitude: number; longitude: number; zoom: number };
}

/** A follow-up that is still to do and whose time has passed. */
export const isOverdue = (a: Pick<Activity, "dueAt" | "doneAt">, now = Date.now()): boolean =>
  a.doneAt === null && a.dueAt !== null && new Date(a.dueAt).getTime() < now;
