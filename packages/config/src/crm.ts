import { z } from "zod";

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

/**
 * How a lead that arrives without an owner is given one (PRD M1 "assignment rules"). Rules are tried first, in order:
 * a lead from that source, or from that city or locality (compared without regard to case), goes to that person.
 * Otherwise the people in `roundRobin` take turns. With no rules and nobody in the round, leads stay unassigned.
 * An owner chosen by hand always wins.
 */
export const ASSIGNMENT_RULE_FIELDS = ["source", "city", "locality"] as const;
export type AssignmentRuleField = (typeof ASSIGNMENT_RULE_FIELDS)[number];

export const assignmentSchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            field: z.enum(ASSIGNMENT_RULE_FIELDS),
            value: z.string().trim().min(1).max(120),
            userId: z.uuid(),
          })
          .strict()
          .refine((r) => r.field !== "source" || (LEAD_SOURCES as readonly string[]).includes(r.value), {
            message: "Unknown lead source",
            path: ["value"],
          }),
      )
      .max(100),
    roundRobin: z
      .array(z.uuid())
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, { message: "A person is listed twice" }),
  })
  .strict();

export type AssignmentSettings = z.infer<typeof assignmentSchema>;
export const DEFAULT_ASSIGNMENT: AssignmentSettings = { rules: [], roundRobin: [] };

/** The first rule that fits the lead, if any. Pure: the caller checks that the person can still take leads. */
export function matchAssignmentRule(
  rules: AssignmentSettings["rules"],
  lead: { source: string; city?: string | null; locality?: string | null },
  eligible: ReadonlySet<string>,
): string | null {
  const same = (a: string | null | undefined, b: string): boolean =>
    typeof a === "string" && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  for (const rule of rules) {
    if (!eligible.has(rule.userId)) continue;
    if (rule.field === "source" ? lead.source === rule.value : same(lead[rule.field], rule.value))
      return rule.userId;
  }
  return null;
}

/**
 * Rule-based lead score (PRD M1 "lead scoring", P1-Q2; no AI). A lead collects points for its budget, its source,
 * a first response given in time, and a site visit that took place; the total is capped at 100. The weights are a
 * tenant setting. The arithmetic itself lives in SQL (`packages/db`), so lists can be sorted by it.
 */
const points = z.number().int().min(0).max(100);
export const scoringSchema = z
  .object({
    /**
     * Budget bands in minor units of the workspace's currency. A lead gets the points of the highest band its budget
     * reaches (its upper budget, or the lower one when only that is known).
     */
    budgetBands: z
      .array(z.object({ fromMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), points }).strict())
      .max(8)
      .refine((bands) => new Set(bands.map((b) => b.fromMinor)).size === bands.length, {
        message: "Two bands start at the same amount",
      }),
    /** Points per lead source; a source that is not listed scores nothing. */
    sources: z.partialRecord(z.enum(LEAD_SOURCES), points),
    respondedInTime: points,
    siteVisitDone: points,
  })
  .strict();

export type ScoringSettings = z.infer<typeof scoringSchema>;

/**
 * Starting weights (P1-Q2, to be confirmed by the workspace): a personal recommendation or a visit to the showroom
 * counts most among the sources. There are no budget bands until the workspace enters them in its own currency.
 */
export const DEFAULT_SCORING: ScoringSettings = {
  budgetBands: [],
  sources: {
    referral: 30,
    walk_in: 25,
    website: 15,
    widget: 15,
    self_serve: 15,
    phone: 15,
    whatsapp: 15,
    email: 10,
    meta_ads: 10,
    google_ads: 10,
    csv_import: 5,
    other: 5,
  },
  respondedInTime: 20,
  siteVisitDone: 30,
};

/** How a score reads at a glance. */
export const scoreLevel = (score: number): "hot" | "warm" | "cold" =>
  score >= 60 ? "hot" : score >= 30 ? "warm" : "cold";

/**
 * What each lead source costs per month, in minor units of the workspace's currency (P1-Q4). Optional per source; a
 * source without a cost simply has no "cost per lead" or "cost per win".
 */
export const sourceCostsSchema = z.partialRecord(
  z.enum(LEAD_SOURCES),
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
);
export type SourceCosts = z.infer<typeof sourceCostsSchema>;

/** A cost shared over a count, in whole minor units, rounded half up. Null when there is nothing to share it over. */
export function costPerUnit(costMinor: number, count: number): number | null {
  if (!Number.isSafeInteger(costMinor) || !Number.isSafeInteger(count) || costMinor < 0 || count <= 0)
    return null;
  return Number((BigInt(costMinor) * 2n + BigInt(count)) / (BigInt(count) * 2n));
}

/**
 * The public enquiry form of a workspace (PRD M1 "website forms, embeddable widget"; P1-Q5: a simple enquiry form in
 * Phase 1). Off until the workspace switches it on. `embedOrigins` are the websites allowed to show the form inside
 * their own pages (an origin is scheme, host and optional port, nothing more).
 */
const origin = z
  .string()
  .max(200)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return (
          (url.protocol === "https:" || url.protocol === "http:") &&
          url.origin === value &&
          /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(url.hostname) // no wildcards: one website per entry
        );
      } catch {
        return false;
      }
    },
    { message: "Give the website's address like https://www.example.com, without a path" },
  );
export const captureSchema = z
  .object({
    enabled: z.boolean(),
    embedOrigins: z
      .array(origin)
      .max(20)
      .refine((list) => new Set(list).size === list.length, { message: "A website is listed twice" }),
  })
  .strict();
export type CaptureSettings = z.infer<typeof captureSchema>;
export const DEFAULT_CAPTURE: CaptureSettings = { enabled: false, embedOrigins: [] };

/** A client is a person or a company (PRD M2). */
export const CLIENT_KINDS = ["individual", "company"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

/** Where a project stands (PRD M2). Shared by the database check (migration 0015), the API and the web app. */
export const PROJECT_STATUSES = [
  "planning",
  "design",
  "execution",
  "on_hold",
  "completed",
  "cancelled",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** The styles a client can lean towards (PRD M4's style library; the library itself arrives in Phase 3). */
export const STYLE_KEYS = [
  "modern",
  "contemporary",
  "minimal",
  "scandinavian",
  "industrial",
  "indian_contemporary",
  "traditional",
  "luxury",
  "arabic_majlis",
] as const;
export type StyleKey = (typeof STYLE_KEYS)[number];

export const PROJECT_MEMBER_ROLES = ["lead", "member"] as const;
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];
