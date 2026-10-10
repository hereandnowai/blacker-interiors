import { INTL_TAG, type Locale } from "@designos/i18n";
import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SitePhone } from "@/components/site-phone";
import { getMe, rawApi } from "@/lib/api";
import type { SitePack } from "@/lib/site-outbox";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: (await getTranslations("sitePhone"))("title"),
    // What lets a phone put this page on its home screen.
    manifest: `/t/${encodeURIComponent(slug)}/site/manifest.webmanifest`,
  };
}

/**
 * The site page for a phone (PRD M13 "offline PWA"; Phase 5 S9). The server gives it what it knows now; from
 * then on the page works from what the phone keeps, with or without a signal. The service worker keeps this
 * page itself, so that it also opens without one.
 */
export default async function SitePhonePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ project?: string }>;
}) {
  const { slug } = await params;
  const asked = (await searchParams).project ?? "";
  const project = UUID.test(asked) ? asked : null;
  const page = `/t/${slug}/site`;
  const t = await getTranslations("sitePhone");
  const me = await getMe(slug, page);
  if (!me.permissions.includes("site.read")) forbidden();
  const pack = await rawApi<SitePack>(`/site-pack${project ? `?project=${project}` : ""}`, slug);
  return (
    <>
      <PageHeader title={t("title")} description={t("intro")} />
      <SitePhone
        slug={slug}
        user={me.userId}
        dateLocale={INTL_TAG[(await getLocale()) as Locale]}
        initial={pack?.status === 200 ? { ...(pack.body as SitePack), at: Date.now() } : null}
        project={project}
      />
      {project && me.permissions.includes("projects.read") ? (
        <p className="mt-6">
          <Link
            href={`/t/${slug}/projects/${project}/site`}
            className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
          >
            {t("openFull")}
          </Link>
        </p>
      ) : null}
    </>
  );
}
