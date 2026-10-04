import { buttonClass, Card, PageHeader } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PrivacyConsentBanner } from "@/components/consent-banner";
import { apiFetch } from "@/lib/api";
import { getSession } from "@/lib/session";
import type { Me } from "./layout";

export default async function Dashboard({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const t = await getTranslations();
  const me = await apiFetch<Me>("/me", { tenant: slug, returnTo: `/t/${slug}` });
  const session = await getSession();
  const roleLabel = t.has(`roles.${me.role}`) ? t(`roles.${me.role}`) : me.role;
  return (
    <>
      <PageHeader
        title={t("dashboard.welcome", {
          name: session?.name && session.name.length > 0 ? session.name : me.email,
        })}
        description={t("dashboard.yourRole", { role: roleLabel })}
      />
      <PrivacyConsentBanner slug={slug} />
      <h2 className="mb-3 text-lg font-semibold">{t("dashboard.quickLinks")}</h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {me.permissions.includes("tenant.settings.read") ? (
          <li>
            <Card>
              <h3 className="font-semibold">{t("dashboard.settings")}</h3>
              <p className="mt-1 text-sm text-slate-600">{t("settings.subtitle")}</p>
              <Link href={`/t/${slug}/settings`} className={`${buttonClass("secondary")} mt-4`}>
                {t("common.open")}
              </Link>
            </Card>
          </li>
        ) : null}
        {me.permissions.includes("audit.read") ? (
          <li>
            <Card>
              <h3 className="font-semibold">{t("dashboard.audit")}</h3>
              <p className="mt-1 text-sm text-slate-600">{t("audit.subtitle")}</p>
              <Link href={`/t/${slug}/audit`} className={`${buttonClass("secondary")} mt-4`}>
                {t("common.open")}
              </Link>
            </Card>
          </li>
        ) : null}
      </ul>
    </>
  );
}
