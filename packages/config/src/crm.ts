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
