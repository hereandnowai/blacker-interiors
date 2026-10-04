"use server";

import { isLocale } from "@designos/i18n";
import { safeReturnTo } from "@designos/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_COOKIE } from "@/i18n/request";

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
