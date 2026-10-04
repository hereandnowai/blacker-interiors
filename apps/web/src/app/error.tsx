"use client";

import { buttonClass, Card } from "@designos/ui";
import { useTranslations } from "next-intl";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  const t = useTranslations("errors");
  return (
    <Card>
      <h1 className="text-2xl font-semibold">{t("genericTitle")}</h1>
      <p className="mt-2 text-slate-700">{t("genericBody", { requestId: error.digest ?? "n/a" })}</p>
      <a href="/" className={`${buttonClass("secondary")} mt-6`}>
        {t("backHome")}
      </a>
    </Card>
  );
}
