import { getTranslations } from "next-intl/server";
import { StatusCard } from "@/components/status-card";

/** A page inside the workspace the user may open, but not this page: keep the workspace navigation around the message. */
export default async function WorkspaceForbidden() {
  const t = await getTranslations("errors");
  return <StatusCard title={t("forbiddenTitle")} body={t("forbiddenBody")} href="/" action={t("backHome")} />;
}
