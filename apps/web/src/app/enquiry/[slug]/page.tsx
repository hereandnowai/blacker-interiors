import { LEAD_PROPERTY_TYPES } from "@designos/config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EnquiryForm } from "@/components/enquiry-form";
import { LanguageSwitcher } from "@/components/language-switcher";
import { enquiryFormConfig } from "@/lib/public-api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const form = SLUG.test(slug) ? await enquiryFormConfig(slug) : null;
  const t = await getTranslations("enquiry");
  return { title: form ? t("title", { workspace: form.workspace }) : undefined, robots: { index: false } };
}

/**
 * A workspace's public enquiry form (PRD M1 "website forms, embeddable widget"). No sign-in. With `?embed=1` it is
 * meant to sit inside the firm's own website: the frame headers for that are set by the proxy, from the list of
 * websites the workspace has named. A workspace that has not switched its form on has no such page.
 */
export default async function EnquiryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ embed?: string }>;
}) {
  const { slug } = await params;
  const embedded = (await searchParams).embed === "1";
  const form = SLUG.test(slug) ? await enquiryFormConfig(slug) : null;
  if (!form) notFound();
  const t = await getTranslations("enquiry");
  const tLegal = await getTranslations("legal");
  const locale = await getLocale();
  return (
    <main id="main" className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
            {t("title", { workspace: form.workspace })}
          </h1>
          <p className="mt-1 text-muted">{t("intro")}</p>
        </div>
        <LanguageSwitcher />
      </div>
      <EnquiryForm
        slug={slug}
        locale={locale}
        embedded={embedded}
        propertyTypes={LEAD_PROPERTY_TYPES}
        privacyHref="/legal/privacy"
        privacyLabel={tLegal("privacyTitle")}
      />
    </main>
  );
}
