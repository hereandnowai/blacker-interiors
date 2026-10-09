import type { Locale } from "@designos/i18n";
import { buttonClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { LeadBoard, type BoardColumn } from "@/components/lead-board";
import { LeadsViewSwitch } from "@/components/leads-view-switch";
import { apiFetch, getMe } from "@/lib/api";
import { budgetText, memberLabel, propertyText, refLabel, type LeadPage, type Pipeline } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("boardTitle") };
}

/** Cards shown per request. Open stages share the newest OPEN_LIMIT leads; Won and Lost show their newest few. */
const OPEN_LIMIT = 100;
const CLOSED_LIMIT = 10;

export default async function LeadsBoardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/board`;
  const t = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const [pipeline, open, won, lost] = await Promise.all([
    apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo }),
    apiFetch<LeadPage>(`/leads?status=open&limit=${String(OPEN_LIMIT)}`, { tenant: slug, returnTo }),
    apiFetch<LeadPage>(`/leads?status=won&limit=${String(CLOSED_LIMIT)}`, { tenant: slug, returnTo }),
    apiFetch<LeadPage>(`/leads?status=lost&limit=${String(CLOSED_LIMIT)}`, { tenant: slug, returnTo }),
  ]);
  const leads = [...open.items, ...won.items, ...lost.items];
  const columns: BoardColumn[] = pipeline.stages.map((stage) => ({
    id: stage.id,
    label: refLabel(stage, "stages", t),
    count: stage.leads,
    cards: leads
      .filter((lead) => lead.stage.id === stage.id)
      .map((lead) => ({
        id: lead.id,
        name: lead.name,
        href: `${base}/${lead.id}`,
        property: propertyText(lead),
        budget: budgetText(lead, locale, t),
        owner: lead.owner ? memberLabel(lead.owner) : null,
      })),
  }));
  const truncated = columns.some((c) => c.cards.length < c.count);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            <LeadsViewSwitch slug={slug} current="board" />
            {me.permissions.includes("leads.write") ? (
              <Link href={`${base}/new`} className={buttonClass("primary")}>
                {t("add")}
              </Link>
            ) : null}
          </>
        }
      />
      <LeadBoard
        slug={slug}
        columns={columns}
        labels={{ move: t("cardMove"), moveTo: t("moveTo"), empty: t("boardEmpty") }}
      />
      <p className="mt-4 max-w-prose text-sm text-muted">{t("boardHint")}</p>
      {truncated ? <p className="mt-1 max-w-prose text-sm text-muted">{t("boardMore")}</p> : null}
    </>
  );
}
