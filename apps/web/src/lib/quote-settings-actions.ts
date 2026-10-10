"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PERCENT = /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** What the form answers with when something was not typed the way it should be: a key under `quoteSettings.errors`. */
export interface QuoteSettingsState {
  error?: string;
}

/**
 * Saves the workspace's quote settings. What is typed is checked here so that the message can say what is wrong;
 * the API checks all of it again and is the one that decides.
 */
export async function saveQuoteSettings(
  _previous: QuoteSettingsState,
  formData: FormData,
): Promise<QuoteSettingsState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/quotes`;
  const numberPrefix = read(formData, "numberPrefix");
  if (!/^[A-Za-z0-9]{1,8}$/.test(numberPrefix)) return { error: "prefix" };
  const days = read(formData, "validityDays");
  if (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 365) return { error: "days" };
  const writer = read(formData, "writer");
  const approver = read(formData, "approver");
  const line = read(formData, "marginLine");
  const quote = read(formData, "marginQuote");
  if (![writer, approver, line, quote].every((value) => PERCENT.test(value))) return { error: "percent" };

  const result = await rawApi<unknown>("/quote-settings", slug, {
    method: "PUT",
    body: {
      numberPrefix,
      validityDays: Number(days),
      discountLimits: { writer, approver },
      marginLimits: { line, quote },
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 400) {
    // The one thing only the API checks: the approvers' limit against the writers'.
    const details = (result.body as { error?: { details?: unknown } }).error?.details;
    const path = Array.isArray(details) ? ((details[0] as { path?: string } | undefined)?.path ?? "") : "";
    return { error: path.startsWith("discountLimits") ? "limits" : "generic" };
  }
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(`/t/${slug}`, "layout");
  redirect(`${page}?saved=1`);
}
