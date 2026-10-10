import { LOCALES, type Locale } from "@designos/i18n";
import { focusRing } from "@designos/ui";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { CurrentUrlField } from "@/components/current-url-field";
import { setLocale } from "@/lib/actions";

/**
 * Plain form + server action: works without client JavaScript, one button per language, labelled in its own script.
 * The person stays on the page they are on, with its query: the address is the browser's own, because this form
 * sits in a layout that is not rendered again as they move from page to page.
 */
export async function LanguageSwitcher() {
  const current = (await getLocale()) as Locale;
  const t = await getTranslations("common");
  const tl = await getTranslations("languages");
  const returnTo = (await headers()).get("x-designos-url") ?? "/";
  return (
    <form
      action={setLocale}
      aria-label={t("language")}
      className="flex items-center gap-0.5 rounded-lg border border-line-strong bg-surface p-0.5"
    >
      <CurrentUrlField name="returnTo" fallback={returnTo} />
      {LOCALES.map((locale) => (
        <button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          lang={locale}
          aria-current={locale === current ? "true" : undefined}
          className={`min-h-10 rounded-md px-2.5 text-sm ${focusRing} ${
            locale === current ? "bg-tint font-semibold text-ink" : "text-ink-soft hover:bg-tint"
          }`}
        >
          {tl(locale)}
        </button>
      ))}
    </form>
  );
}
