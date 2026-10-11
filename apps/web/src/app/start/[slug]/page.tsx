import { loadMessages, type Locale } from "@designos/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { PlanStart, type PlanStartConfig, type VisitView } from "@/components/plan-start";
import { readVisit, SLUG } from "@/lib/plan-start";
import { publicApi, publicSend } from "@/lib/public-api";

type Form = PlanStartConfig & { defaultLocale: string };

const formOf = async (slug: string): Promise<Form | null> => {
  if (!SLUG.test(slug)) return null;
  const result = await publicApi<Form>(slug, "/intake-form");
  return result?.status === 200 ? (result.body as Form) : null;
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const form = await formOf(slug);
  const t = await getTranslations("planStart");
  return { title: form ? t("title", { workspace: form.workspace }) : undefined, robots: { index: false } };
}

/**
 * "Send your plan, get a first proposal": a workspace's public page (PRD 8, the self-serve generator; Phase 3
 * S14). No sign-in. A workspace that has not switched the page on has no such page. A visitor who comes back
 * within a few days finds their visit where they left it.
 */
export default async function PlanStartPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const form = await formOf(slug);
  if (!form) notFound();
  const t = await getTranslations("planStart");
  const locale = (await getLocale()) as Locale;
  const messages = loadMessages(locale);
  const visit = await readVisit(slug);
  const state = visit
    ? await publicSend(slug, `/intakes/${visit.id}`, { headers: { "X-Intake-Token": visit.token } })
    : null;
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
      <PlanStart
        slug={slug}
        locale={locale}
        config={form}
        initial={state?.status === 200 ? (state.body as VisitView) : null}
        labels={{
          roomTypes: messages.plans.roomTypes,
          styles: messages.designs.styles,
          tiers: messages.designs.tiers,
        }}
      />
    </main>
  );
}
