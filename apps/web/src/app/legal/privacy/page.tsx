import { CONSENT_TEXT_VERSIONS } from "@designos/config";
import { Card, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { env } from "@/lib/env";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("legal");
  return { title: t("privacyTitle") };
}

const SECTIONS = [
  "controller",
  "data",
  "purpose",
  "ai",
  "location",
  "retention",
  "rights",
  "cookies",
  "contact",
] as const;

/** Public page. The legal entity comes from configuration (open question Q9) and shows a visible placeholder until set. */
export default async function PrivacyPage() {
  const t = await getTranslations("legal");
  const e = env();
  const values = {
    entity: e.LEGAL_ENTITY_NAME,
    address: e.LEGAL_ENTITY_ADDRESS,
    email: e.LEGAL_CONTACT_EMAIL,
  };
  return (
    <article>
      <PageHeader
        title={t("privacyTitle")}
        description={t("version", { version: CONSENT_TEXT_VERSIONS.privacy_notice })}
      />
      <p role="note" className="mb-6 rounded border border-amber-300 bg-amber-50 p-3 text-amber-950">
        {t("draftBanner")}
      </p>
      <div className="space-y-4">
        {SECTIONS.map((key) => (
          <Card key={key}>
            <h2 className="text-lg font-semibold">{t(`${key}Title`)}</h2>
            <p className="mt-2 text-slate-800">{t(`${key}Body`, values)}</p>
          </Card>
        ))}
      </div>
    </article>
  );
}
