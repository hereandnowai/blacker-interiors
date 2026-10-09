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
