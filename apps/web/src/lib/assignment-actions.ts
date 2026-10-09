"use server";

import { LEAD_SOURCES } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AssignmentRule {
  field: "source" | "city" | "locality";
  value: string;
  userId: string;
}
export interface Assignment {
  rules: AssignmentRule[];
  roundRobin: string[];
  candidates: { userId: string; name: string | null; email: string }[];
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Reads the current assignment settings, applies one change and saves the whole of them, then returns to the page
 * (with an error code in the address if the API refused). `change` returns null when the form itself is not usable.
 */
async function update(
  formData: FormData,
  change: (current: Assignment) => Pick<Assignment, "rules" | "roundRobin"> | "value" | null,
): Promise<never> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/assignment`;
  const login = `/auth/login?returnTo=${encodeURIComponent(page)}`;
  const current = await rawApi<Assignment>("/crm/assignment", slug);
  if (!current || current.status === 401) redirect(login);
  if (current.status === 403) forbidden();
  if (current.status !== 200) redirect(`${page}?error=generic`);
  const next = change(current.body as Assignment);
  if (next === null) notFound();
  if (next === "value") redirect(`${page}?error=value`);
  const saved = await rawApi<Assignment>("/crm/assignment", slug, { method: "PUT", body: next });
  if (!saved || saved.status === 401) redirect(login);
  if (saved.status === 403) forbidden();
  revalidatePath(page);
  if (saved.status === 200) redirect(`${page}?saved=1`);
  const code = (saved.body as { error?: { code?: string } }).error?.code;
  redirect(`${page}?error=${code === "invalid_member" ? "member" : "generic"}`);
}

/** The people who take turns: those ticked, in the order the page lists them. */
export async function saveRound(formData: FormData): Promise<void> {
  const ticked = new Set(formData.getAll("member").filter((v): v is string => typeof v === "string"));
  await update(formData, (current) => ({
    rules: current.rules,
    roundRobin: current.candidates.map((c) => c.userId).filter((id) => ticked.has(id)),
  }));
}

export async function addRule(formData: FormData): Promise<void> {
  const field = read(formData, "field");
  const value = read(formData, "value");
  const userId = read(formData, "userId");
  await update(formData, (current) => {
    if (!UUID.test(userId) || (field !== "source" && field !== "city" && field !== "locality")) return null;
    if (field === "source" && !(LEAD_SOURCES as readonly string[]).includes(value)) return null;
    if (value === "" || value.length > 120) return "value";
    return { rules: [...current.rules, { field, value, userId }], roundRobin: current.roundRobin };
  });
}

/** Removes the rule at `index`, if it is still the rule the page showed (someone else may have changed the list). */
export async function removeRule(formData: FormData): Promise<void> {
  const index = Number(read(formData, "index"));
  const shown = read(formData, "rule");
  await update(formData, (current) => {
    const rule = current.rules[index];
    if (!rule || `${rule.field}|${rule.value}|${rule.userId}` !== shown) {
      return { rules: current.rules, roundRobin: current.roundRobin };
    }
    return { rules: current.rules.filter((_, i) => i !== index), roundRobin: current.roundRobin };
  });
}
