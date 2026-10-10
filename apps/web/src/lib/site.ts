/** A day on a project's site as the API returns it (`GET /projects/:id/site-days/:date`). */
export const ATTENDANCE_STATUSES = ["present", "half_day", "absent"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface SitePhoto {
  id: string;
  fileName: string;
  contentType: string;
  bytes: number;
  uploadedAt: string;
}

export interface SiteDay {
  project: { id: string; name: string };
  date: string;
  today: string;
  currency: string;
  log: {
    workDone: string;
    problems: string | null;
    planNext: string | null;
    writtenBy: string | null;
    updatedAt: string;
    photos: SitePhoto[];
  } | null;
  attendance: {
    name: string;
    trade: string | null;
    status: AttendanceStatus;
    /** In major units; null for those who only read. */
    dailyRate: string | null;
    note: string | null;
  }[];
  known: { name: string; trade: string | null; dailyRate: string | null }[];
  actions: "write"[];
}

export interface SiteDays {
  today: string;
  days: {
    date: string;
    log: { workDone: string; photos: number } | null;
    attendance: { present: number; halfDay: number; absent: number } | null;
  }[];
}

/** How many empty rows the attendance sheet offers, and how large a photo may be when it is sent. */
export const ATTENDANCE_SPARE_ROWS = 4;
export const SITE_PHOTO_MAX_BYTES = 10_000_000;
/** The longest side of a photo after it was made smaller in the browser (P5-Q13). */
export const SITE_PHOTO_LONGEST_SIDE = 2000;
