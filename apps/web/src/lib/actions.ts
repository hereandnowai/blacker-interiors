"use server";

import { isLocale } from "@designos/i18n";
import { safeReturnTo } from "@designos/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_COOKIE, resolveRequestLocale } from "@/i18n/request";
import { CONSENT_TEXT_VERSIONS } from "@designos/config";
import { revalidatePath } from "next/cache";
import { apiFetch } from "@/lib/api";

/** Stores the user's language choice for a year and returns to the page they were on. */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  const returnTo = safeReturnTo(
    typeof formData.get("returnTo") === "string" ? (formData.get("returnTo") as string) : "/",
  );
  if (isLocale(locale)) {
    (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  }
  redirect(returnTo);
}

/** Records that the signed-in user has read the current privacy notice (append-only consent record, audited by the API). */
export async function acceptPrivacyNotice(formData: FormData): Promise<void> {
  const slug = formData.get("slug");
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]?$/.test(slug)) return;
  const returnTo = `/t/${slug}`;
  await apiFetch("/consents", {
    tenant: slug,
    returnTo,
    method: "POST",
    body: {
      purpose: "privacy_notice",
      decision: "granted",
      textVersion: CONSENT_TEXT_VERSIONS.privacy_notice,
      locale: await resolveRequestLocale(),
    },
  });
  revalidatePath(returnTo);
  redirect(returnTo);
}
