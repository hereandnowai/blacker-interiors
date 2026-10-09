"use client";

import { buttonClass, Card } from "@designos/ui";
import { useTranslations } from "next-intl";

/** Client component, so it cannot render the server-side header: it provides its own `<main>` landmark instead. */
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  const t = useTranslations("errors");
  return (
    <main id="main" className="mx-auto w-full max-w-2xl px-4 py-16">
      <Card>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{t("genericTitle")}</h1>
        <p className="mt-2 text-ink-soft">{t("genericBody", { requestId: error.digest ?? "n/a" })}</p>
        <a href="/" className={`${buttonClass("secondary")} mt-6`}>
          {t("backHome")}
        </a>
      </Card>
    </main>
  );
}
