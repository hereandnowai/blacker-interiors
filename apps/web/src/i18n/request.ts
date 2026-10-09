import { DEFAULT_LOCALE, isLocale, loadMessages, type Locale } from "@designos/i18n";
import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { getMyTenantsQuiet } from "@/lib/api";
import { ENQUIRY_PATH, enquiryFormConfig } from "@/lib/public-api";
import { getSession } from "@/lib/session";

export const LOCALE_COOKIE = "NEXT_LOCALE";
const TENANT_PATH = /^\/t\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]?)(\/|$)/;

/**
 * Locale precedence: the user's own choice (cookie) > the default language of the workspace in the URL >
 * the default language of the user's first workspace > English. Lookups are quiet (never redirect or throw), so
 * choosing a language can never break rendering, including the error pages themselves.
 */
export async function resolveRequestLocale(): Promise<Locale> {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  const path = (await headers()).get("x-designos-path") ?? "";
  // A workspace's public enquiry form speaks the workspace's language to a visitor who has not chosen one.
  const formOf = ENQUIRY_PATH.exec(path)?.[1];
  if (formOf) {
    const form = await enquiryFormConfig(formOf);
    return form && isLocale(form.defaultLocale) ? form.defaultLocale : DEFAULT_LOCALE;
  }
  if (!(await getSession())) return DEFAULT_LOCALE;
  const slug = TENANT_PATH.exec(path)?.[1];
  const tenants = await getMyTenantsQuiet();
  const tenant = (slug ? tenants.find((t) => t.slug === slug) : undefined) ?? tenants[0];
  return tenant && isLocale(tenant.defaultLocale) ? tenant.defaultLocale : DEFAULT_LOCALE;
}

export default getRequestConfig(async () => {
  const locale = await resolveRequestLocale();
  return { locale, messages: loadMessages(locale) };
});
