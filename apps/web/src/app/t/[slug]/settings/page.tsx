import { Badge, buttonClass, Card, DescriptionList, PageHeader } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";

interface TenantProfile {
  name: string;
  region: string;
  baseCurrency: string;
  defaultLocale: string;
  locales: string[];
  lengthUnit: string;
  areaUnit: string;
  timezone: string;
  taxProfile: Record<string, unknown>;
  aiEnabled: boolean;
  aiPolicy: string;
}

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const t = await getTranslations();
  const p = await apiFetch<TenantProfile>("/tenant", { tenant: slug, returnTo: `/t/${slug}/settings` });
  const me = await getMe(slug, `/t/${slug}/settings`);
  const lang = (code: string): string => (t.has(`languages.${code}`) ? t(`languages.${code}`) : code);
  const unit = (code: string): string => (t.has(`units.${code}`) ? t(`units.${code}`) : code);
  const tax = Object.entries(p.taxProfile).filter(([, v]) => v !== null && v !== undefined);
  return (
    <>
      <PageHeader
        title={t("settings.title")}
        description={t("settings.subtitle")}
        actions={
          <>
            <Badge>{t("common.readOnly")}</Badge>
            <Link href={`/t/${slug}/settings/working-hours`} className={buttonClass("secondary")}>
              {t("workingHours.open")}
            </Link>
            {me.permissions.includes("leads.assign") ? (
              <Link href={`/t/${slug}/settings/assignment`} className={buttonClass("secondary")}>
                {t("assignment.open")}
              </Link>
            ) : null}
            {me.permissions.includes("pipeline.manage") ? (
              <Link href={`/t/${slug}/settings/enquiry-form`} className={buttonClass("secondary")}>
                {t("capture.open")}
              </Link>
            ) : null}
            {me.permissions.includes("pipeline.manage") ? (
              <Link href={`/t/${slug}/settings/lead-score`} className={buttonClass("secondary")}>
                {t("scoring.open")}
              </Link>
            ) : null}
            {me.permissions.includes("templates.manage") ? (
              <Link href={`/t/${slug}/settings/templates`} className={buttonClass("secondary")}>
                {t("templates.title")}
              </Link>
            ) : null}
            {me.permissions.includes("pipeline.manage") ? (
              <Link href={`/t/${slug}/settings/pipeline`} className={buttonClass("secondary")}>
                {t("pipeline.open")}
              </Link>
            ) : null}
            {me.permissions.includes("tenant.settings.update") ? (
              <Link href={`/t/${slug}/settings/plan-page`} className={buttonClass("secondary")}>
                {t("planPage.open")}
              </Link>
            ) : null}
            {me.permissions.includes("ai.use") || me.permissions.includes("ai.settings.manage") ? (
              <Link href={`/t/${slug}/settings/ai`} className={buttonClass("secondary")}>
                {t("aiSettings.open")}
              </Link>
            ) : null}
            {me.permissions.includes("tenant.settings.update") ? (
              <Link href={`/t/${slug}/settings/quotes`} className={buttonClass("secondary")}>
                {t("quoteSettings.open")}
              </Link>
            ) : null}
            {me.permissions.includes("tenant.settings.update") ? (
              <Link href={`/t/${slug}/settings/letterhead`} className={buttonClass("secondary")}>
                {t("letterhead.open")}
              </Link>
            ) : null}
            {me.permissions.includes("tenant.settings.update") ? (
              <Link href={`/t/${slug}/settings/billing`} className={buttonClass("secondary")}>
                {t("billing.open")}
              </Link>
            ) : null}
            {me.permissions.includes("contracts.templates.manage") ? (
              <Link href={`/t/${slug}/settings/contract-templates`} className={buttonClass("secondary")}>
                {t("contracts.templates.open")}
              </Link>
            ) : null}
          </>
        }
      />
      <Card>
        <DescriptionList
          items={[
            { label: t("settings.name"), value: p.name },
            { label: t("settings.region"), value: p.region },
            { label: t("settings.currency"), value: p.baseCurrency },
            {
              label: t("settings.defaultLanguage"),
              value: <span lang={p.defaultLocale}>{lang(p.defaultLocale)}</span>,
            },
            { label: t("settings.languages"), value: p.locales.map((l) => lang(l)).join(", ") },
            { label: t("settings.lengthUnit"), value: unit(p.lengthUnit) },
            { label: t("settings.areaUnit"), value: unit(p.areaUnit) },
            { label: t("settings.timezone"), value: p.timezone },
            {
              label: t("settings.taxProfile"),
              value: tax.length ? (
                <ul className="space-y-0.5">
                  {tax.map(([k, v]) => (
                    <li key={k}>
                      <span className="text-muted">{k}:</span>{" "}
                      {typeof v === "boolean" ? (v ? t("common.yes") : t("common.no")) : String(v)}
                    </li>
                  ))}
                </ul>
              ) : (
                t("common.none")
              ),
            },
            { label: t("settings.ai"), value: p.aiEnabled ? t("common.yes") : t("common.no") },
            {
              label: t("settings.aiPolicy"),
              value: t.has(`aiPolicy.${p.aiPolicy}`) ? t(`aiPolicy.${p.aiPolicy}`) : p.aiPolicy,
            },
          ]}
        />
        <p className="mt-6 text-sm text-muted">{t("settings.readOnlyNote")}</p>
      </Card>
    </>
  );
}
