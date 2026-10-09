import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, DescriptionList, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { deleteLead, moveLead } from "@/lib/lead-actions";
import { apiFetch, getMe } from "@/lib/api";
import {
  budgetText,
  memberLabel,
  propertyText,
  refLabel,
  type Lead,
  type Pipeline,
  type StageEvent,
} from "@/lib/leads";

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
  const [pipeline, history] = await Promise.all([
    apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo }),
    apiFetch<{ items: StageEvent[] }>(`/leads/${lead.id}/history`, { tenant: slug, returnTo }),
  ]);
  const canWrite = me.permissions.includes("leads.write");
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short" });
  const property = propertyText(lead);
  const notSet = <span className="font-normal text-muted">{t("notSet")}</span>;
  const ltr = (value: string | null) => (value ? <span dir="ltr">{value}</span> : notSet);
  const stageName = refLabel(lead.stage, "stages", t);
  const currentIndex = pipeline.stages.findIndex((s) => s.id === lead.stage.id);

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
            <Badge tone={STATUS_TONE[lead.status]}>{stageName}</Badge>
            {canWrite ? (
              <Link href={`${base}/${lead.id}/edit`} className={buttonClass("primary")}>
                {t("edit")}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="flex max-w-3xl flex-col gap-5">
        <Card aria-labelledby="lead-stage">
          <h2 id="lead-stage" className="mb-3 text-lg font-bold text-ink">
            {t("stage")}
          </h2>
          <ol className="flex flex-wrap gap-2">
            {pipeline.stages.map((stage, index) => {
              const current = stage.id === lead.stage.id;
              const done = currentIndex >= 0 && index < currentIndex && stage.kind === "open";
              return (
                <li
                  key={stage.id}
                  aria-current={current ? "step" : undefined}
                  className={`rounded-full border px-3 py-1.5 text-sm ${
                    current
                      ? "border-accent bg-accent font-semibold text-on-accent"
                      : done
                        ? "border-tint bg-tint font-semibold text-ink-soft"
                        : "border-line-strong bg-surface text-muted"
                  }`}
                >
                  {refLabel(stage, "stages", t)}
                </li>
              );
            })}
          </ol>
          {lead.lostReason ? (
            <p className="mt-3 text-ink-soft">
              {t("lostReason")}:{" "}
              <span className="font-semibold">{refLabel(lead.lostReason, "lostReasons", t)}</span>
            </p>
          ) : null}
          {canWrite ? (
            <form action={moveLead} className="mt-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={lead.id} />
              <input type="hidden" name="back" value="lead" />
              <div className="flex flex-col gap-1">
                <label htmlFor="stageId" className="text-sm font-semibold text-ink">
                  {t("moveTo")}
                </label>
                <select id="stageId" name="stageId" defaultValue={lead.stage.id} className={inputClass}>
                  {pipeline.stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {refLabel(stage, "stages", t)}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={buttonClass("secondary")}>
                {t("move")}
              </button>
            </form>
          ) : null}
        </Card>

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
        <Card aria-labelledby="lead-history">
          <h2 id="lead-history" className="mb-2 text-lg font-bold text-ink">
            {t("history")}
          </h2>
          {history.items.length === 0 ? (
            <p className="text-muted">{t("historyEmpty")}</p>
          ) : (
            <ol className="flex flex-col">
              {history.items.map((event) => (
                <li key={event.id} className="border-t border-line py-3 first:border-t-0 first:pt-0">
                  <p className="font-semibold text-ink">
                    {event.from
                      ? t("historyMoved", {
                          from: refLabel(event.from, "stages", t),
                          to: refLabel(event.to, "stages", t),
                        })
                      : t("historyStarted", { to: refLabel(event.to, "stages", t) })}
                    {event.lostReason ? ` (${refLabel(event.lostReason, "lostReasons", t)})` : ""}
                  </p>
                  <p className="text-sm text-muted">
                    {event.by ? `${memberLabel(event.by)} · ` : ""}
                    <time dateTime={event.at}>{when.format(new Date(event.at))}</time>
                  </p>
                </li>
              ))}
            </ol>
          )}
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
