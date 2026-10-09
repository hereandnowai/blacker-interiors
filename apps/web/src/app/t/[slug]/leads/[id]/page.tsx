import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, DescriptionList, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { deleteLead } from "@/lib/lead-actions";
import { apiFetch, getMe } from "@/lib/api";
import { budgetText, memberLabel, propertyText, type Lead } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("title") };
}

const STATUS_TONE = { open: "neutral", won: "good", lost: "bad" } as const;

export default async function LeadPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const lead = await apiFetch<Lead>(`/leads/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short" });
  const property = propertyText(lead);
  const notSet = <span className="font-normal text-muted">{t("notSet")}</span>;
  const ltr = (value: string | null) => (value ? <span dir="ltr">{value}</span> : notSet);

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={lead.name}
        {...(property ? { description: property } : {})}
        actions={
          <>
            <Badge tone={STATUS_TONE[lead.status]}>{t(`statuses.${lead.status}`)}</Badge>
            {me.permissions.includes("leads.write") ? (
              <Link href={`${base}/${lead.id}/edit`} className={buttonClass("primary")}>
                {t("edit")}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="flex max-w-3xl flex-col gap-5">
        <Card>
          <h2 className="mb-4 text-lg font-bold text-ink">{t("details")}</h2>
          <DescriptionList
            items={[
              { label: t("phone"), value: ltr(lead.phone) },
              { label: t("email"), value: ltr(lead.email) },
              { label: t("source"), value: t(`sources.${lead.source}`) },
              { label: t("owner"), value: lead.owner ? memberLabel(lead.owner) : t("unassigned") },
              {
                label: t("propertyType"),
                value: lead.propertyType ? t(`propertyTypes.${lead.propertyType}`) : notSet,
              },
              { label: t("configuration"), value: lead.configuration ?? notSet },
              { label: t("locality"), value: lead.locality ?? notSet },
              { label: t("city"), value: lead.city ?? notSet },
              { label: t("budget"), value: budgetText(lead, locale, t) ?? notSet },
              {
                label: t("added"),
                value: <time dateTime={lead.createdAt}>{when.format(new Date(lead.createdAt))}</time>,
              },
              {
                label: t("updated"),
                value: <time dateTime={lead.updatedAt}>{when.format(new Date(lead.updatedAt))}</time>,
              },
            ]}
          />
        </Card>
        <Card>
          <h2 className="mb-2 text-lg font-bold text-ink">{t("notes")}</h2>
          {lead.notes ? <p className="whitespace-pre-line text-ink">{lead.notes}</p> : <p>{notSet}</p>}
        </Card>
        {me.permissions.includes("leads.delete") ? (
          <details className="rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
              {t("delete")}
            </summary>
            <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
            <form action={deleteLead} className="mt-4">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={lead.id} />
              <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                {t("deleteYes")}
              </button>
            </form>
          </details>
        ) : null}
      </div>
    </>
  );
}
