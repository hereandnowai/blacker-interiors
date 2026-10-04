import { Badge, Card, DescriptionList, PageHeader } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";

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
  const lang = (code: string): string => (t.has(`languages.${code}`) ? t(`languages.${code}`) : code);
  const unit = (code: string): string => (t.has(`units.${code}`) ? t(`units.${code}`) : code);
  const tax = Object.entries(p.taxProfile).filter(([, v]) => v !== null && v !== undefined);
  return (
    <>
      <PageHeader
        title={t("settings.title")}
        description={t("settings.subtitle")}
        actions={<Badge>{t("common.readOnly")}</Badge>}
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
                      <span className="text-slate-600">{k}:</span>{" "}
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
        <p className="mt-6 text-sm text-slate-600">{t("settings.readOnlyNote")}</p>
      </Card>
    </>
  );
}
