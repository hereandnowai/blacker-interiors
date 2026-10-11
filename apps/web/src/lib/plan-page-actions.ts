"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;
const TIERS = ["essential", "standard", "premium"] as const;

/** What the form answers with when something was not typed the way it should be: a key under `planPage.errors`. */
export interface PlanPageState {
  error?: string;
}

/**
 * Saves what a workspace sets about its public plan page: whether it is on, how the range is shown, and the
 * firm's own rate for each kind of room and budget. What is typed is checked here so that the message can say
 * what is wrong; the API checks all of it again and is the one that decides.
 */
export async function savePlanPage(_previous: PlanPageState, formData: FormData): Promise<PlanPageState> {
  const read = (key: string): string => {
    const v = formData.get(key);
    return typeof v === "string" ? v.trim() : "";
  };
  const slug = read("slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/plan-page`;
  const belowPercent = read("belowPercent");
  const abovePercent = read("abovePercent");
  const roundTo = read("roundTo");
  if (!AMOUNT.test(belowPercent) || Number(belowPercent) > 100) return { error: "percent" };
  if (!AMOUNT.test(abovePercent) || !AMOUNT.test(roundTo)) return { error: "number" };
  const rates: Record<(typeof TIERS)[number], Record<string, string>> = {
    essential: {},
    standard: {},
    premium: {},
  };
  for (const [key, value] of formData.entries()) {
    const found = /^rate\.(essential|standard|premium)\.([a-z_]{1,40})$/.exec(key);
    if (!found || typeof value !== "string" || value.trim() === "") continue;
    if (!AMOUNT.test(value.trim())) return { error: "number" };
    rates[found[1] as (typeof TIERS)[number]][found[2] ?? ""] = value.trim();
  }
  const enabled = formData.get("enabled") === "on";
  if (enabled && !TIERS.every((tier) => Object.values(rates[tier]).some((rate) => Number(rate) > 0)))
    return { error: "rates" };
  const result = await rawApi<unknown>("/intake-settings", slug, {
    method: "PUT",
    body: { enabled, belowPercent, abovePercent, roundTo, rates },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(`/t/${slug}`, "layout");
  redirect(`${page}?saved=1`);
}
