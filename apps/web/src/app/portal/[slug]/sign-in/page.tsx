import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { PortalSignIn } from "@/components/portal-sign-in";
import { SLUG } from "@/lib/portal";
import { publicApi } from "@/lib/public-api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("portal.signIn"))("heading"), robots: { index: false } };
}

/** Where a client's sign-in link lands (Phase 3 S9). The link's secret never reaches this server by the address. */
export default async function PortalSignInPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const workspace = await publicApi<{ name: string }>(slug, "/portal/workspace");
  if (workspace?.status !== 200) notFound();
  const t = await getTranslations("portal.signIn");
  return (
    <main id="main" className="mx-auto w-full max-w-xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{t("heading")}</h1>
        <LanguageSwitcher />
      </div>
      <PortalSignIn slug={slug} workspace={(workspace.body as { name: string }).name} />
    </main>
  );
}
