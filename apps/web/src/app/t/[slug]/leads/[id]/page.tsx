import { scoreLevel } from "@designos/config";
import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, DescriptionList, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { ActivityForm } from "@/components/activity-form";
import { LeadPlanVisit } from "@/components/lead-plan-visit";
import { LeadTimeline } from "@/components/lead-timeline";
import { WhatsAppForm } from "@/components/whatsapp-form";
import { ACTIVITY_KINDS, type ActivityList, type MapConfig } from "@/lib/activities";
import { deleteLead, mergeLead, moveLead } from "@/lib/lead-actions";
import { convertLead } from "@/lib/project-actions";
import { apiFetch, getMe } from "@/lib/api";
import { getSession } from "@/lib/session";
import { messageChoices, TEMPLATE_LOCALES, type MessageTemplate } from "@/lib/templates";
import {
  budgetText,
  memberLabel,
  propertyText,
  refLabel,
  type DuplicateLead,
  type Lead,
  type Member,
  type Pipeline,
  type StageEvent,
} from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("title") };
}

const STATUS_TONE = { open: "neutral", won: "good", lost: "bad" } as const;
const SCORE_TONE = { hot: "good", warm: "warn", cold: "neutral" } as const;

export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ whatsapp?: string }>;
}) {
  const { slug, id } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("leads");
  const ta = await getTranslations("activities");
  const tw = await getTranslations("whatsapp");
  const tl = await getTranslations("languages");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const lead = await apiFetch<Lead>(`/leads/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const canWrite = me.permissions.includes("leads.write");
  // Follow-ups can be given to someone else only by a person who may assign leads and may see the member list.
  const canAssign = me.permissions.includes("leads.assign") && me.permissions.includes("users.read");
  const [pipeline, history, activities, mapConfig, duplicates, members] = await Promise.all([
    apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo }),
    apiFetch<{ items: StageEvent[] }>(`/leads/${lead.id}/history`, { tenant: slug, returnTo }),
    apiFetch<ActivityList>(`/leads/${lead.id}/activities`, { tenant: slug, returnTo }),
    apiFetch<MapConfig>("/map/config", { tenant: slug, returnTo }),
    apiFetch<{ items: DuplicateLead[] }>(`/leads/${lead.id}/duplicates`, { tenant: slug, returnTo }),
    canWrite && canAssign
      ? apiFetch<{ items: Member[] }>("/members", { tenant: slug, returnTo })
      : Promise.resolve(null),
  ]);
  // WhatsApp click-to-chat: for someone who works this lead, when there is a number to write to.
  const whatsapp =
    canWrite && lead.phone
      ? await Promise.all([
          apiFetch<{ items: MessageTemplate[] }>("/message-templates", { tenant: slug, returnTo }),
          apiFetch<{ name: string; defaultLocale: string }>("/tenant", { tenant: slug, returnTo }),
          getSession(),
        ]).then(([templates, workspace, session]) => ({
          preferred: workspace.defaultLocale,
          choices: messageChoices(templates.items, locale, {
            name: lead.name,
            workspace: workspace.name,
            me: session?.name && session.name.length > 0 ? session.name : me.email,
          }),
        }))
      : null;
  // Times are shown on the workspace's clock, not the server's.
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: activities.timezone,
  });
  // Maps: tiles come from this app's own address. A new pin starts near the last place marked on this lead, if any.
  const mapSettings = mapConfig.enabled
    ? {
        tileUrl: `/t/${slug}/map-tiles/{z}/{x}/{y}`,
        attribution: mapConfig.attribution,
        maxZoom: mapConfig.maxZoom,
      }
    : null;
  const lastSpot = activities.items.find((a) => a.location?.latitude != null)?.location;
  const mapStart =
    lastSpot?.latitude != null && lastSpot.longitude != null
      ? { latitude: lastSpot.latitude, longitude: lastSpot.longitude, zoom: 15 }
      : mapConfig.center;
  const canMerge = canWrite && me.permissions.includes("leads.delete");
  // Converting makes a client and a project, so it needs the right to write all three.
  const canConvert =
    canWrite &&
    lead.status === "won" &&
    lead.project === null &&
    ["clients.read", "clients.write", "projects.write"].every((p) => me.permissions.includes(p));
  const matching = canConvert
    ? await apiFetch<{ items: { id: string; name: string }[] }>(`/leads/${lead.id}/matching-clients`, {
        tenant: slug,
        returnTo,
      })
    : { items: [] };
  const convertMessages = {
    nameRequired: t("convert.errors.nameRequired"),
    notWon: t("convert.errors.notWon"),
    already: t("convert.errors.already"),
    clientInvalid: t("convert.errors.clientInvalid"),
    generic: t("convert.errors.generic"),
  };
  const property = propertyText(lead);
  const notSet = <span className="font-normal text-muted">{t("notSet")}</span>;
  const ltr = (value: string | null) => (value ? <span dir="ltr">{value}</span> : notSet);
  const stageName = refLabel(lead.stage, "stages", t);
  // The first-response timer: shown while an open lead waits, and afterwards as "answered in time" or "late".
  const due = lead.firstResponseDueAt;
  const answered = lead.firstResponseAt;
  const firstResponse = answered ? (
    <span className="flex flex-wrap items-center gap-2">
      <time dateTime={answered}>{t("responded", { when: when.format(new Date(answered)) })}</time>
      {due ? (
        answered <= due ? (
          <Badge tone="good">{t("respondedInTime")}</Badge>
        ) : (
          <Badge tone="warn">{t("respondedLate")}</Badge>
        )
      ) : null}
    </span>
  ) : due && lead.status === "open" ? (
    <span className="flex flex-wrap items-center gap-2">
      <time dateTime={due}>{t("responseBy", { when: when.format(new Date(due)) })}</time>
      {new Date(due).getTime() <= Date.now() ? <Badge tone="bad">{t("responseOverdue")}</Badge> : null}
    </span>
  ) : null;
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
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          {duplicates.items.length > 0 ? (
            <section
              aria-labelledby="lead-duplicates"
              className="rounded-xl border border-warn bg-warn-tint p-5"
            >
              <h2 id="lead-duplicates" className="text-lg font-bold text-ink">
                {t("duplicates.title")}
              </h2>
              <p className="mt-1 text-ink-soft">{t("duplicates.intro")}</p>
              <ul className="mt-3 flex flex-col">
                {duplicates.items.map((d, index) => (
                  <li
                    key={d.id ?? `hidden-${String(index)}`}
                    className="flex flex-col gap-1 border-t border-line-strong py-3 first:border-t-0"
                  >
                    <p className="font-semibold text-ink">
                      {d.id ? (
                        <Link
                          href={`${base}/${d.id}`}
                          aria-label={t("duplicates.open", { name: d.name })}
                          className={`rounded underline underline-offset-4 ${focusRing}`}
                        >
                          {d.name}
                        </Link>
                      ) : (
                        d.name
                      )}
                    </p>
                    <p className="text-sm text-ink-soft">
                      {t(`duplicates.${d.matchedOn}`)} · {refLabel(d.stage, "stages", t)} ·{" "}
                      {d.owner ? memberLabel(d.owner) : t("unassigned")} ·{" "}
                      <time dateTime={d.createdAt}>{when.format(new Date(d.createdAt))}</time>
                    </p>
                    {d.id === null ? <p className="text-sm text-ink-soft">{t("duplicates.hidden")}</p> : null}
                    {d.id && canMerge ? (
                      <details className="text-sm">
                        <summary
                          aria-label={t("duplicates.mergeLabel", { name: d.name })}
                          className={`inline-flex min-h-11 cursor-pointer items-center rounded font-semibold text-ink ${focusRing}`}
                        >
                          {t("duplicates.merge")}
                        </summary>
                        <p className="mt-1 text-ink-soft">{t("duplicates.mergeConfirm")}</p>
                        <form action={mergeLead} className="mt-2">
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="id" value={lead.id} />
                          <input type="hidden" name="sourceId" value={d.id} />
                          <button type="submit" className={buttonClass("secondary")}>
                            {t("duplicates.mergeYes")}
                          </button>
                        </form>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {lead.project ? (
            <section
              aria-labelledby="lead-project"
              className="rounded-xl border border-good bg-good-tint p-5"
            >
              <h2 id="lead-project" className="text-lg font-bold text-ink">
                {t("convert.done")}
              </h2>
              {me.permissions.includes("projects.read") ? (
                <Link
                  href={`/t/${slug}/projects/${lead.project.id}`}
                  aria-label={`${t("convert.openProject")}: ${lead.project.name}`}
                  className={`mt-2 inline-flex min-h-11 items-center rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {lead.project.name}
                </Link>
              ) : (
                <p className="mt-1 text-ink-soft">{lead.project.name}</p>
              )}
            </section>
          ) : null}
          {canConvert ? (
            <Card aria-labelledby="lead-convert">
              <h2 id="lead-convert" className="text-lg font-bold text-ink">
                {t("convert.title")}
              </h2>
              <p className="mt-1 mb-4 text-ink-soft">{t("convert.intro")}</p>
              <ActionForm action={convertLead} messages={convertMessages} className="flex flex-col gap-4">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={lead.id} />
                <div className="flex flex-col gap-1">
                  <label htmlFor="convert-name" className="text-sm font-semibold text-ink">
                    {t("convert.projectName")}
                  </label>
                  <input
                    id="convert-name"
                    name="projectName"
                    required
                    maxLength={200}
                    defaultValue={[lead.name, lead.locality ?? lead.city].filter(Boolean).join(", ")}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="convert-client" className="text-sm font-semibold text-ink">
                    {t("convert.client")}
                  </label>
                  <select
                    id="convert-client"
                    name="client"
                    defaultValue={matching.items[0]?.id ?? "new:individual"}
                    className={inputClass}
                  >
                    {matching.items.map((c) => (
                      <option key={c.id} value={c.id}>
                        {t("convert.existing", { name: c.name })}
                      </option>
                    ))}
                    <option value="new:individual">{t("convert.newPerson")}</option>
                    <option value="new:company">{t("convert.newCompany")}</option>
                  </select>
                </div>
                <button type="submit" className={`${buttonClass("primary")} self-start`}>
                  {t("convert.submit")}
                </button>
              </ActionForm>
            </Card>
          ) : null}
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
                ...(firstResponse ? [{ label: t("firstResponse"), value: firstResponse }] : []),
                {
                  label: t("score"),
                  value: (
                    <span className="flex flex-wrap items-center gap-2">
                      {lead.score}
                      <Badge tone={SCORE_TONE[scoreLevel(lead.score)]}>
                        {t(`scoreLevels.${scoreLevel(lead.score)}`)}
                      </Badge>
                    </span>
                  ),
                },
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
          {lead.source === "self_serve" ? <LeadPlanVisit slug={slug} leadId={lead.id} /> : null}
          {canWrite ? (
            <Card aria-labelledby="lead-whatsapp">
              <h2 id="lead-whatsapp" className="text-lg font-bold text-ink">
                {tw("title")}
              </h2>
              {whatsapp ? (
                <>
                  <p className="mt-1 mb-3 text-sm text-muted">{tw("intro")}</p>
                  {q.whatsapp === "empty" || q.whatsapp === "error" ? (
                    <p role="alert" className="mb-3 rounded-lg bg-bad-tint p-3 font-semibold text-bad">
                      {tw(q.whatsapp === "empty" ? "errors.empty" : "errors.generic")}
                    </p>
                  ) : null}
                  <WhatsAppForm
                    action={`${base}/${lead.id}/whatsapp`}
                    choices={whatsapp.choices}
                    languages={TEMPLATE_LOCALES.map((code) => ({ code, label: tl(code) }))}
                    preferred={whatsapp.preferred}
                    labels={{
                      template: tw("template"),
                      language: tw("language"),
                      message: tw("message"),
                      open: tw("open"),
                    }}
                  />
                </>
              ) : (
                <p className="mt-1 text-muted">{tw("noPhone")}</p>
              )}
              {me.permissions.includes("templates.manage") ? (
                <p className="mt-3">
                  <Link
                    href={`/t/${slug}/settings/templates`}
                    className={`rounded text-sm font-semibold text-accent underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {tw("manage")}
                  </Link>
                </p>
              ) : null}
            </Card>
          ) : null}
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
        <Card aria-labelledby="lead-activity" className="min-w-0">
          <h2 id="lead-activity" className="mb-4 text-lg font-bold text-ink">
            {ta("title")}
          </h2>
          {canWrite ? (
            <details className="mb-6 rounded-lg border border-line p-4" open>
              <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                {ta("addTitle")}
              </summary>
              <div className="mt-4">
                <ActivityForm
                  slug={slug}
                  target={{ leadId: lead.id }}
                  kinds={ACTIVITY_KINDS}
                  timezone={activities.timezone}
                  me={me.userId}
                  {...(mapSettings ? { map: { settings: mapSettings, start: mapStart } } : {})}
                  {...(members
                    ? { members: members.items.map((m) => ({ userId: m.userId, label: memberLabel(m) })) }
                    : {})}
                />
              </div>
            </details>
          ) : null}
          <LeadTimeline
            slug={slug}
            target={{ leadId: lead.id }}
            activities={activities.items}
            stageEvents={history.items}
            format={(iso) => when.format(new Date(iso))}
            map={mapSettings}
            canWrite={canWrite}
            canRemove={(a) => a.createdBy === me.userId || me.permissions.includes("leads.delete")}
          />
        </Card>
      </div>
    </>
  );
}
