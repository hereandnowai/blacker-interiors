/** CRM vocabulary shared by the database checks (migration 0008), the API and the web app. Keep the three in step. */
export const LEAD_SOURCES = [
  "website",
  "widget",
  "self_serve",
  "meta_ads",
  "google_ads",
  "email",
  "phone",
  "whatsapp",
  "walk_in",
  "referral",
  "csv_import",
  "other",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_PROPERTY_TYPES = [
  "apartment",
  "villa",
  "independent_house",
  "office",
  "retail",
  "hospitality",
  "other",
] as const;
export type LeadPropertyType = (typeof LEAD_PROPERTY_TYPES)[number];

export const LEAD_STATUSES = ["open", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** What can be logged on a lead or planned as a follow-up (migration 0010). A note is only ever logged. */
export const ACTIVITY_KINDS = ["call", "note", "meeting", "site_visit", "whatsapp", "email"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** Kinds that can carry a place. */
export const ACTIVITY_KINDS_WITH_PLACE = ["site_visit", "meeting"] as const satisfies readonly ActivityKind[];
