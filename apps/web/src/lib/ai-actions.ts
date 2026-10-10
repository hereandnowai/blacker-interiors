"use server";

import { AI_POLICIES, CONSENT_TEXT_VERSIONS, type AiPolicy } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { resolveRequestLocale } from "@/i18n/request";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** What the form answers with when the policy could not be saved: a key under `aiSettings.policy.errors`. */
export interface AiPolicyState {
  error?: string;
}

/** Saves what the workspace allows AI to do: every approved provider, Groq only, or nothing. */
export async function saveAiPolicy(_previous: AiPolicyState, formData: FormData): Promise<AiPolicyState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/ai`;
  const policy = read(formData, "policy");
  if (!(AI_POLICIES as readonly string[]).includes(policy)) return { error: "generic" };
  const result = await rawApi<unknown>("/ai/policy", slug, {
    method: "PUT",
    body: { policy: policy as AiPolicy },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { error: "generic" };
  revalidatePath(`/t/${slug}`, "layout");
  redirect(`${page}?saved=1`);
}

/**
 * Records a person's answer to the notice about what the free AI services do with content: accepted or not. The
 * answer is kept with the version of the text and the language it was read in; a later answer replaces it.
 */
export async function answerAiNotice(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/ai`;
  const decision = read(formData, "decision") === "granted" ? "granted" : "declined";
  const result = await rawApi<unknown>("/consents", slug, {
    method: "POST",
    body: {
      purpose: "ai_free_tier_data_use",
      decision,
      textVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
      locale: await resolveRequestLocale(),
      providers: ["groq", "google-ai-studio"],
    },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(page);
  redirect(page);
}
