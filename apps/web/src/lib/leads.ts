import "server-only";
import { formatMoney, type Locale } from "@designos/i18n";

export interface Lead {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  propertyType: string | null;
  configuration: string | null;
  locality: string | null;
  city: string | null;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  budgetCurrency: string | null;
  notes: string | null;
  status: "open" | "won" | "lost";
  stage: StageRef & { id: string; kind: "open" | "won" | "lost" };
  lostReason: (StageRef & { id: string }) | null;
  owner: { userId: string; name: string | null; email: string } | null;
  /** First-response timer: answer by `firstResponseDueAt`; `firstResponseAt` once someone did. Null: no timer. */
  firstResponseDueAt: string | null;
  firstResponseAt: string | null;
  /** Rule-based score, 0 to 100. */
  score: number;
  /** The project this lead became, once converted. */
  project: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** Another lead with the same phone or e-mail. `id` is null when the viewer may not open it. */
export interface DuplicateLead {
  id: string | null;
  name: string;
  matchedOn: "phone" | "email" | "both";
  stage: StageRef & { kind: "open" | "won" | "lost" };
  owner: { userId: string; name: string | null; email: string } | null;
  createdAt: string;
}

/** An open lead nobody has answered yet ("My day"). */
export interface AwaitingResponse {
  lead: { id: string; name: string };
  dueAt: string;
  overdue: boolean;
  owner: { userId: string; name: string | null; email: string } | null;
}

/** A stage or lost reason: `key` for the ones a workspace starts with (translated), `name` once the workspace names it. */
export interface StageRef {
  key: string | null;
  name: string | null;
}

export interface Stage extends StageRef {
  id: string;
  kind: "open" | "won" | "lost";
  position: number;
  leads: number;
}

export interface Pipeline {
  stages: Stage[];
  lostReasons: (StageRef & { id: string; active: boolean })[];
}

export interface StageEvent {
  id: string;
  at: string;
  from: StageRef | null;
  to: StageRef;
  lostReason: StageRef | null;
  by: { name: string | null; email: string } | null;
}

interface Labels {
  (key: string): string;
  has: (key: string) => boolean;
}

/** The workspace's own name for a stage or reason, else the translated standard one, else the raw key. */
export function refLabel(ref: StageRef, group: "stages" | "lostReasons", t: Labels): string {
  if (ref.name) return ref.name;
  const key = `${group}.${ref.key ?? ""}`;
  return ref.key && t.has(key) ? t(key) : (ref.key ?? "");
}

export interface LeadPage {
  items: Lead[];
  nextCursor: string | null;
}

export interface Member {
  userId: string;
  name: string | null;
  email: string;
  role: string;
}

export const memberLabel = (m: { name: string | null; email: string }): string =>
  m.name && m.name.trim().length > 0 ? m.name : m.email;

/** "₹15,00,000 – ₹25,00,000", "From ₹5,00,000", "Up to ₹8,00,000", or null when no budget was given. */
export function budgetText(
  lead: Pick<Lead, "budgetMinMinor" | "budgetMaxMinor" | "budgetCurrency">,
  locale: Locale,
  t: (key: "budgetFrom" | "budgetUpTo", values: { amount: string }) => string,
): string | null {
  const currency = lead.budgetCurrency;
  if (!currency) return null;
  const min = lead.budgetMinMinor === null ? null : formatMoney(lead.budgetMinMinor, currency, locale);
  const max = lead.budgetMaxMinor === null ? null : formatMoney(lead.budgetMaxMinor, currency, locale);
  if (min && max) return min === max ? min : `${min} – ${max}`;
  if (min) return t("budgetFrom", { amount: min });
  if (max) return t("budgetUpTo", { amount: max });
  return null;
}

/** "3BHK · Anna Nagar, Chennai" from whichever parts exist. */
export function propertyText(lead: Pick<Lead, "configuration" | "locality" | "city">): string | null {
  const place = [lead.locality, lead.city].filter((p): p is string => Boolean(p)).join(", ");
  const parts = [lead.configuration, place].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(" · ") : null;
}
