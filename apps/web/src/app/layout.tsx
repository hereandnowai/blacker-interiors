import { directionOf, type Locale } from "@designos/i18n";
import "@fontsource/noto-sans/400.css";
import "@fontsource/noto-sans/600.css";
import "@fontsource/noto-sans-arabic/400.css";
import "@fontsource/noto-sans-arabic/600.css";
import "@fontsource/noto-sans-tamil/400.css";
import "@fontsource/noto-sans-tamil/600.css";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Header } from "@/components/header";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return { title: { default: t("appName"), template: `%s | ${t("appName")}` } };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await getLocale()) as Locale;
  const messages = await getMessages();
  const t = await getTranslations("common");
  const tl = await getTranslations("legal");
  return (
    <html lang={locale} dir={directionOf(locale)}>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <a
            href="#main"
            className="absolute start-2 top-2 z-50 -translate-y-20 rounded bg-white px-3 py-2 text-sm font-medium text-teal-900 shadow focus:translate-y-0"
          >
            {t("skipToContent")}
          </a>
          <Header />
          <main id="main" className="mx-auto max-w-6xl px-4 py-8">
            {children}
          </main>
          <footer className="mx-auto max-w-6xl px-4 pb-10 text-sm">
            <a href="/legal/privacy" className="text-slate-700 underline underline-offset-4">
              {tl("privacyTitle")}
            </a>
          </footer>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
