import { LOCALES, type Locale } from "@designos/i18n";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "@/lib/actions";

/** Plain form + server action: works without client JavaScript, one button per language, labelled in its own script. */
export async function LanguageSwitcher() {
  const current = (await getLocale()) as Locale;
  const t = await getTranslations("common");
  const tl = await getTranslations("languages");
  const returnTo = (await headers()).get("x-designos-url") ?? "/";
  return (
    <form action={setLocale} aria-label={t("language")} className="flex items-center gap-1">
      <input type="hidden" name="returnTo" value={returnTo} />
      {LOCALES.map((locale) => (
        <button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          lang={locale}
          aria-current={locale === current ? "true" : undefined}
          className={`min-h-9 rounded px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700 ${
            locale === current ? "bg-teal-800 font-medium text-white" : "text-slate-800 hover:bg-slate-100"
          }`}
        >
          {tl(locale)}
        </button>
      ))}
    </form>
  );
}
