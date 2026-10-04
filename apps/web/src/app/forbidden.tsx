import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonClass, Card } from "@designos/ui";

export default async function Forbidden() {
  const t = await getTranslations("errors");
  return (
    <Card>
      <h1 className="text-2xl font-semibold">{t("forbiddenTitle")}</h1>
      <p className="mt-2 text-slate-700">{t("forbiddenBody")}</p>
      <Link href="/" className={`${buttonClass("secondary")} mt-6`}>
        {t("backHome")}
      </Link>
    </Card>
  );
}
