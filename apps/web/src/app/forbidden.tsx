import { getTranslations } from "next-intl/server";
import { SiteFrame } from "@/components/site-frame";
import { StatusCard } from "@/components/status-card";

export default async function Forbidden() {
  const t = await getTranslations("errors");
  return (
    <SiteFrame>
      <StatusCard title={t("forbiddenTitle")} body={t("forbiddenBody")} href="/" action={t("backHome")} />
    </SiteFrame>
  );
}
