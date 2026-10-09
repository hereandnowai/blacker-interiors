import { getTranslations } from "next-intl/server";
import { SiteFrame } from "@/components/site-frame";
import { StatusCard } from "@/components/status-card";

export default async function NotFound() {
  const t = await getTranslations("errors");
  return (
    <SiteFrame>
      <StatusCard title={t("notFoundTitle")} body={t("notFoundBody")} href="/" action={t("backHome")} />
    </SiteFrame>
  );
}
