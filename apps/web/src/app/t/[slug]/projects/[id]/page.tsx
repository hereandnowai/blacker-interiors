import { BUDGET_TIERS, DESIGN_STYLES } from "@designos/config";
import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  DescriptionList,
  Field,
  focusRing,
  inputClass,
  PageHeader,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { ActivityForm } from "@/components/activity-form";
import { LeadTimeline } from "@/components/lead-timeline";
import { MapDisclosure } from "@/components/map-disclosure";
import { ACTIVITY_KINDS, type Activity, type MapConfig } from "@/lib/activities";
import { MoneyGlance } from "@/components/money-glance";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import { startDesign } from "@/lib/design-actions";
import { DESIGN_STATUS_TONE, DESIGN_STEP_ERRORS, type DesignList } from "@/lib/designs";
import { PLAN_STATUS_TONE, type PlanList } from "@/lib/floor-plans";
import { CONTRACT_STATUS_TONE, type ContractSummary } from "@/lib/contracts";
import {
  INVOICE_STATUS_TONE,
  type InvoiceSummary,
  type MoneyGlance as MoneyGlanceFigures,
} from "@/lib/invoices";
import { memberLabel, type Member, type StageEvent } from "@/lib/leads";
import { deleteProject, makeProjectLead, removeProjectMember, setProjectMember } from "@/lib/project-actions";
import { PROJECT_STATUS_TONE, projectBudget, propertyAddress, type ProjectDetail } from "@/lib/projects";
import { startQuote } from "@/lib/quote-actions";
import { STATUS_TONE, type QuoteSummary, type QuoteTemplateSummary } from "@/lib/quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("projects"))("title") };
}

interface Timeline {
  items: Activity[];
  stageEvents: StageEvent[];
  timezone: string;
}

/**
 * One project: who it is for and where, its areas, budget, styles and scope, its team, and one timeline of everything
 * that happened, including the history of the lead it came from (PRD M2).
 */
export default async function ProjectPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/projects`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("projects");
  const ta = await getTranslations("activities");
  const tl = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const project = await apiFetch<ProjectDetail>(`/projects/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const canWrite = me.permissions.includes("projects.write");
  const seesQuotes = me.permissions.includes("quotes.read");
  const tq = await getTranslations("quotes");
  const quotes = seesQuotes
    ? (
        await apiFetch<{ items: QuoteSummary[] }>(`/projects/${project.id}/quotes`, {
          tenant: slug,
          returnTo,
        })
      ).items
    : [];
  const tc = await getTranslations("contracts");
  const contracts = me.permissions.includes("contracts.read")
    ? (
        await apiFetch<{ items: ContractSummary[] }>(`/projects/${project.id}/contracts`, {
          tenant: slug,
          returnTo,
        })
      ).items
    : [];
  const ti = await getTranslations("invoices");
  const tr = await getTranslations("requirement");
  const tpr = await getTranslations("production");
  const ts = await getTranslations("schedule");
  const tp = await getTranslations("plans");
  const td = await getTranslations("designs");
  const designs = me.permissions.includes("designs.read")
    ? await apiFetch<DesignList>(`/projects/${project.id}/designs`, { tenant: slug, returnTo })
    : null;
  const designMessages: Record<string, string> = {};
  for (const key of DESIGN_STEP_ERRORS) designMessages[key] = td(`errors.${key}`);
  const plans = me.permissions.includes("plans.read")
    ? await apiFetch<PlanList>(`/projects/${project.id}/floor-plans`, { tenant: slug, returnTo })
    : null;
  const tsite = await getTranslations("site");
  // Per currency (there is normally one); empty while no contract of the project is signed.
  const figures = me.permissions.includes("invoices.read")
    ? (
        await apiFetch<{ items: MoneyGlanceFigures[] }>(`/projects/${project.id}/money`, {
          tenant: slug,
          returnTo,
        })
      ).items
    : [];
  const invoices = me.permissions.includes("invoices.read")
    ? (
        await apiFetch<{ items: InvoiceSummary[] }>(`/projects/${project.id}/invoices`, {
          tenant: slug,
          returnTo,
        })
      ).items
    : [];
  const quoteTemplates = me.permissions.includes("quotes.write")
    ? (await apiFetch<{ items: QuoteTemplateSummary[] }>("/quote-templates", { tenant: slug, returnTo }))
        .items
    : [];
  const tqt = await getTranslations("quoteTemplates");
  const [timeline, mapConfig, members] = await Promise.all([
    apiFetch<Timeline>(`/projects/${project.id}/activities`, { tenant: slug, returnTo }),
    apiFetch<MapConfig>("/map/config", { tenant: slug, returnTo }),
    canWrite && me.permissions.includes("users.read")
      ? rawApi<{ items: Member[] }>("/members", slug)
      : Promise.resolve(null),
  ]);
  const everyone = members?.status === 200 ? (members.body as { items: Member[] }).items : [];
  const notOnTeam = everyone.filter((m) => !project.team.some((member) => member.userId === m.userId));
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timeline.timezone,
  });
  const mapSettings = mapConfig.enabled
    ? {
        tileUrl: `/t/${slug}/map-tiles/{z}/{x}/{y}`,
        attribution: mapConfig.attribution,
        maxZoom: mapConfig.maxZoom,
      }
    : null;
  const property = project.property;
  const spot =
    property?.latitude != null && property.longitude != null
      ? { latitude: property.latitude, longitude: property.longitude }
      : null;
  const lastSpot = timeline.items.find((a) => a.location?.latitude != null)?.location;
  const mapStart =
    lastSpot?.latitude != null && lastSpot.longitude != null
      ? { latitude: lastSpot.latitude, longitude: lastSpot.longitude, zoom: 15 }
      : spot
        ? { ...spot, zoom: 15 }
        : mapConfig.center;
  const unit = t.has(`units.${project.areaUnit}`) ? t(`units.${project.areaUnit}`) : project.areaUnit;
  const notSet = <span className="font-normal text-muted">{t("notSet")}</span>;
  const area = (value: string | null) => (value ? `${value} ${unit}` : notSet);
  const address = property ? propertyAddress(property) : null;
  const propertyKind = [
    property?.propertyType ? tl(`propertyTypes.${property.propertyType}`) : null,
    property?.configuration,
  ]
    .filter(Boolean)
    .join(" · ");
  // Follow-ups can be given to the team. Whoever is writing is offered too, also when they are not on the team.
  const assignable = [
    ...(project.team.some((m) => m.userId === me.userId) ? [] : [{ userId: me.userId, label: me.email }]),
    ...project.team.map((m) => ({ userId: m.userId, label: memberLabel(m) })),
  ];
  const teamMessages = { memberInvalid: t("errors.memberInvalid"), generic: t("errors.generic") };
  const hidden = (userId?: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={project.id} />
      {userId ? <input type="hidden" name="userId" value={userId} /> : null}
    </>
  );

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={project.name}
        description={project.client.name}
        actions={
          <>
            <Badge tone={PROJECT_STATUS_TONE[project.status]}>{t(`statuses.${project.status}`)}</Badge>
            {canWrite ? (
              <Link href={`${base}/${project.id}/edit`} className={buttonClass("primary")}>
                {t("edit")}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <Card aria-labelledby="project-details">
            <h2 id="project-details" className="mb-4 text-lg font-bold text-ink">
              {t("details")}
            </h2>
            <DescriptionList
              items={[
                {
                  label: t("client"),
                  value: me.permissions.includes("clients.read") ? (
                    <Link
                      href={`/t/${slug}/clients/${project.client.id}`}
                      className={`rounded underline underline-offset-4 ${focusRing}`}
                    >
                      {project.client.name}
                    </Link>
                  ) : (
                    project.client.name
                  ),
                },
                {
                  label: tl("phone"),
                  value: project.client.phone ? <span dir="ltr">{project.client.phone}</span> : notSet,
                },
                { label: t("property"), value: property ? (property.label ?? address ?? notSet) : notSet },
                { label: t("address"), value: property?.label && address ? address : notSet },
                { label: t("configuration"), value: propertyKind || notSet },
                { label: t("carpetArea", { unit }), value: area(project.carpetArea) },
                { label: t("builtUpArea", { unit }), value: area(project.builtUpArea) },
                { label: t("budget"), value: projectBudget(project, locale, t) ?? notSet },
                {
                  label: t("styles"),
                  value:
                    project.stylePreferences.length > 0
                      ? project.stylePreferences.map((style) => t(`styleNames.${style}`)).join(", ")
                      : notSet,
                },
                {
                  label: t("added"),
                  value: <time dateTime={project.createdAt}>{when.format(new Date(project.createdAt))}</time>,
                },
              ]}
            />
            {spot && mapSettings ? (
              <div className="mt-3">
                <MapDisclosure
                  settings={mapSettings}
                  point={spot}
                  summary={ta("map.showOnMap")}
                  unavailable={ta("map.unavailable")}
                  labels={{ map: ta("map.label"), zoomIn: ta("map.zoomIn"), zoomOut: ta("map.zoomOut") }}
                />
              </div>
            ) : null}
            {project.sourceLeadId && me.permissions.includes("leads.read") ? (
              <p className="mt-4 text-sm text-ink-soft">
                {t("fromLead")}{" "}
                <Link
                  href={`/t/${slug}/leads/${project.sourceLeadId}`}
                  className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                >
                  {t("openLead")}
                </Link>
              </p>
            ) : null}
          </Card>
          <Card>
            <h2 className="mb-2 text-lg font-bold text-ink">{t("scope")}</h2>
            {project.scope ? (
              <p className="whitespace-pre-line text-ink">{project.scope}</p>
            ) : (
              <p>{notSet}</p>
            )}
          </Card>
          {seesQuotes ? (
            <Card aria-labelledby="project-quotes">
              <h2 id="project-quotes" className="mb-2 text-lg font-bold text-ink">
                {tq("title")}
              </h2>
              {quotes.length === 0 ? (
                <p className="text-muted">{tq("none")}</p>
              ) : (
                <ul className="flex flex-col">
                  {quotes.map((q) => (
                    <li
                      key={q.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 first:border-t-0"
                    >
                      <Link
                        href={`/t/${slug}/quotes/${q.id}`}
                        className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                      >
                        {q.number}
                      </Link>
                      <Badge tone={STATUS_TONE[q.latest.status]}>{tq(`statuses.${q.latest.status}`)}</Badge>
                      {q.latest.warningCount > 0 ? (
                        <Badge tone="warn">{tq("toCheck", { count: q.latest.warningCount })}</Badge>
                      ) : null}
                      <span className="ms-auto text-ink">
                        {formatMoney(q.latest.payableMinor, q.latest.currency, locale)}
                      </span>
                      {q.title ? <span className="basis-full text-sm text-muted">{q.title}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              {me.permissions.includes("quotes.write") ? (
                <form action={startQuote} className="mt-3 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="projectId" value={project.id} />
                  {quoteTemplates.length > 0 ? (
                    <Field label={tqt("startFrom")} htmlFor="quote-start-from">
                      <select id="quote-start-from" name="templateId" defaultValue="" className={inputClass}>
                        <option value="">{tqt("emptyQuote")}</option>
                        {quoteTemplates.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : null}
                  <button type="submit" className={buttonClass("secondary")}>
                    {tq("start")}
                  </button>
                </form>
              ) : null}
            </Card>
          ) : null}
          {contracts.length > 0 ? (
            <Card aria-labelledby="project-contracts">
              <h2 id="project-contracts" className="mb-2 text-lg font-bold text-ink">
                {tc("title")}
              </h2>
              <ul className="flex flex-col">
                {contracts.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 first:border-t-0"
                  >
                    <Link
                      href={`/t/${slug}/contracts/${c.id}`}
                      className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                    >
                      {c.number}
                    </Link>
                    <Badge tone={CONTRACT_STATUS_TONE[c.status]}>{tc(`statuses.${c.status}`)}</Badge>
                    <span className="ms-auto text-ink">{formatMoney(c.totalMinor, c.currency, locale)}</span>
                    <span className="basis-full text-sm text-muted">
                      {tc("fromQuote", { number: c.quoteNumber, n: c.quoteVersionNo })}
                      {c.title ? ` · ${c.title}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {figures.map((f) => (
            <MoneyGlance
              key={f.currency}
              id={`project-money-${f.currency}`}
              figures={f}
              locale={locale}
              ofProject
            />
          ))}
          {invoices.length > 0 ? (
            <Card aria-labelledby="project-invoices">
              <h2 id="project-invoices" className="mb-2 text-lg font-bold text-ink">
                {ti("title")}
              </h2>
              <ul className="flex flex-col">
                {invoices.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-3 first:border-t-0"
                  >
                    <Link
                      href={`/t/${slug}/invoices/${invoice.id}`}
                      className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                    >
                      {invoice.number ?? ti(`draftOf.${invoice.kind}`)}
                    </Link>
                    <Badge tone={INVOICE_STATUS_TONE[invoice.status]}>
                      {ti(`statuses.${invoice.status}`)}
                    </Badge>
                    <span className="ms-auto text-ink">
                      {formatMoney(invoice.totalMinor, invoice.currency, locale)}
                    </span>
                    <span className="basis-full text-sm text-muted">
                      {ti(`kinds.${invoice.kind}`)} · {invoice.label} · {invoice.contractNumber}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {me.permissions.includes("stock.read") ? (
            <Card aria-labelledby="project-materials">
              <h2 id="project-materials" className="mb-2 text-lg font-bold text-ink">
                {tr("title")}
              </h2>
              <p className="text-ink-soft">{tr("about")}</p>
              <p className="mt-2">
                <Link
                  href={`${base}/${project.id}/materials`}
                  className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {tr("open")}
                </Link>
              </p>
            </Card>
          ) : null}
          {plans ? (
            <Card aria-labelledby="project-plans">
              <h2 id="project-plans" className="mb-2 text-lg font-bold text-ink">
                {tp("title")}
              </h2>
              <p className="text-ink-soft">{tp("aboutProject")}</p>
              {plans.items.length === 0 ? (
                <p className="mt-2 text-muted">{tp("none")}</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {plans.items.map((plan) => (
                    <li key={plan.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link
                        href={`${base}/${project.id}/plans/${plan.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {plan.name}
                      </Link>
                      <Badge tone={PLAN_STATUS_TONE[plan.status]}>{tp(`statuses.${plan.status}`)}</Badge>
                      <span className="text-ink-soft">
                        {tp("summary", {
                          count: plan.roomCount,
                          area: plan.area,
                          unit: tp(`areaUnits.${plans.areaUnit}`),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {plans.canWrite ? (
                <p className="mt-3">
                  <Link href={`${base}/${project.id}/plans/new`} className={buttonClass("secondary")}>
                    {tp("add")}
                  </Link>
                </p>
              ) : null}
            </Card>
          ) : null}
          {designs ? (
            <Card aria-labelledby="project-designs">
              <h2 id="project-designs" className="mb-2 text-lg font-bold text-ink">
                {td("title")}
              </h2>
              <p className="text-ink-soft">{td("aboutProject")}</p>
              {designs.items.length === 0 ? (
                <p className="mt-2 text-muted">{td("none")}</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {designs.items.map((design) => (
                    <li key={design.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link
                        href={`${base}/${project.id}/designs/${design.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {design.name}
                      </Link>
                      <Badge tone={DESIGN_STATUS_TONE[design.status]}>
                        {td(`statuses.${design.status}`)}
                      </Badge>
                      <span className="text-ink-soft">
                        {td("summary", {
                          rooms: design.roomCount,
                          items: design.itemCount,
                          n: design.version,
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {designs.canWrite ? (
                <ActionForm
                  action={startDesign}
                  messages={designMessages}
                  className="mt-3 flex flex-wrap items-end gap-3"
                >
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="projectId" value={project.id} />
                  <Field label={td("start.name")} htmlFor="design-new-name">
                    <input
                      id="design-new-name"
                      name="name"
                      required
                      maxLength={120}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                  <Field label={td("start.plan")} htmlFor="design-new-plan">
                    <select id="design-new-plan" name="floorPlanId" defaultValue="" className={inputClass}>
                      <option value="">{td("start.noPlan")}</option>
                      {designs.plans.map((plan) => (
                        <option key={plan.id} value={plan.id}>
                          {td("start.planOption", { name: plan.name, count: plan.roomCount })}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={td("start.style")} htmlFor="design-new-style">
                    <select id="design-new-style" name="style" defaultValue="" className={inputClass}>
                      <option value="">{td("start.anyStyle")}</option>
                      {DESIGN_STYLES.map((style) => (
                        <option key={style} value={style}>
                          {td(`styles.${style}`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={td("start.budget")} htmlFor="design-new-budget">
                    <select
                      id="design-new-budget"
                      name="budgetTier"
                      defaultValue="standard"
                      className={inputClass}
                    >
                      {BUDGET_TIERS.map((tier) => (
                        <option key={tier} value={tier}>
                          {td(`tiers.${tier}`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {designs.plans.length > 0 ? (
                    <div className="flex basis-full flex-col gap-1">
                      <label className="flex min-h-11 items-center gap-3 font-semibold text-ink">
                        <input
                          type="checkbox"
                          name="furnish"
                          value="1"
                          defaultChecked
                          aria-describedby="design-new-furnish-hint"
                        />
                        {td("start.furnish")}
                      </label>
                      <p id="design-new-furnish-hint" className="max-w-3xl text-sm text-ink-soft">
                        {td("start.furnishHint")}
                      </p>
                    </div>
                  ) : null}
                  <button type="submit" className={buttonClass("secondary")}>
                    {td("start.submit")}
                  </button>
                </ActionForm>
              ) : null}
            </Card>
          ) : null}
          {me.permissions.includes("schedule.read") ? (
            <Card aria-labelledby="project-schedule">
              <h2 id="project-schedule" className="mb-2 text-lg font-bold text-ink">
                {ts("title")}
              </h2>
              <p className="text-ink-soft">{ts("aboutProject")}</p>
              <p className="mt-2">
                <Link
                  href={`${base}/${project.id}/schedule`}
                  className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {ts("openProject")}
                </Link>
              </p>
            </Card>
          ) : null}
          {me.permissions.includes("site.read") ? (
            <Card aria-labelledby="project-site">
              <h2 id="project-site" className="mb-2 text-lg font-bold text-ink">
                {tsite("title")}
              </h2>
              <p className="text-ink-soft">{tsite("aboutProject")}</p>
              <p className="mt-2">
                <Link
                  href={`${base}/${project.id}/site`}
                  className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {tsite("openProject")}
                </Link>
              </p>
            </Card>
          ) : null}
          {me.permissions.includes("production.read") ? (
            <Card aria-labelledby="project-production">
              <h2 id="project-production" className="mb-2 text-lg font-bold text-ink">
                {tpr("title")}
              </h2>
              <p className="text-ink-soft">{tpr("aboutProject")}</p>
              <p className="mt-2">
                <Link
                  href={`/t/${slug}/production?stage=all&project=${project.id}`}
                  className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {tpr("openProjectOrders")}
                </Link>
              </p>
            </Card>
          ) : null}
          <Card aria-labelledby="project-team">
            <h2 id="project-team" className="mb-2 text-lg font-bold text-ink">
              {t("team")}
            </h2>
            <ul className="flex flex-col">
              {project.team.map((member) => (
                <li
                  key={member.userId}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-3 first:border-t-0"
                >
                  <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 font-semibold text-ink">
                    {memberLabel(member)}
                    <Badge tone={member.role === "lead" ? "good" : "neutral"}>{t(member.role)}</Badge>
                  </p>
                  {canWrite ? (
                    <>
                      {member.role === "lead" ? null : (
                        <form action={makeProjectLead}>
                          {hidden(member.userId)}
                          <input type="hidden" name="role" value="lead" />
                          <button
                            type="submit"
                            aria-label={t("makeLeadLabel", { name: memberLabel(member) })}
                            className={buttonClass("ghost")}
                          >
                            {t("makeLead")}
                          </button>
                        </form>
                      )}
                      <details className="text-sm">
                        <summary
                          aria-label={t("removeMemberLabel", { name: memberLabel(member) })}
                          className={`inline-flex min-h-11 cursor-pointer items-center rounded font-semibold text-ink-soft ${focusRing}`}
                        >
                          {t("removeMember")}
                        </summary>
                        <form action={removeProjectMember} className="mt-1">
                          {hidden(member.userId)}
                          <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                            {t("removeYes")}
                          </button>
                        </form>
                      </details>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
            {canWrite && notOnTeam.length > 0 ? (
              <details className="mt-4 rounded-lg border border-line p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("addMember")}
                </summary>
                <ActionForm
                  action={setProjectMember}
                  messages={teamMessages}
                  className="mt-4 flex flex-col gap-4"
                >
                  {hidden()}
                  <Field label={t("person")} htmlFor="team-person">
                    <select id="team-person" name="userId" required className={inputClass}>
                      {notOnTeam.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {memberLabel(m)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <label className="flex min-h-11 items-center gap-2 text-ink">
                    <input type="checkbox" name="asLead" className={`size-4 accent-accent ${focusRing}`} />
                    {t("asLead")}
                  </label>
                  <button type="submit" className={`${buttonClass("secondary")} self-start`}>
                    {t("add")}
                  </button>
                </ActionForm>
              </details>
            ) : null}
          </Card>
          {me.permissions.includes("projects.delete") ? (
            <details className="rounded-xl border border-line bg-surface p-5">
              <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
                {t("delete")}
              </summary>
              <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
              <form action={deleteProject} className="mt-4">
                {hidden()}
                <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                  {t("deleteYes")}
                </button>
              </form>
            </details>
          ) : null}
        </div>

        <Card aria-labelledby="project-activity" className="min-w-0">
          <h2 id="project-activity" className="mb-4 text-lg font-bold text-ink">
            {ta("title")}
          </h2>
          <details className="mb-6 rounded-lg border border-line p-4" open>
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {ta("addTitle")}
            </summary>
            <div className="mt-4">
              <ActivityForm
                slug={slug}
                target={{ projectId: project.id }}
                kinds={ACTIVITY_KINDS}
                timezone={timeline.timezone}
                me={me.userId}
                {...(mapSettings ? { map: { settings: mapSettings, start: mapStart } } : {})}
                {...(canWrite ? { members: assignable } : {})}
              />
            </div>
          </details>
          <LeadTimeline
            slug={slug}
            target={{ projectId: project.id }}
            activities={timeline.items}
            stageEvents={timeline.stageEvents}
            format={(iso) => when.format(new Date(iso))}
            map={mapSettings}
            canWrite
            canRemove={(a) =>
              a.createdBy === me.userId ||
              me.permissions.includes("projects.delete") ||
              (a.leadId !== null && me.permissions.includes("leads.delete"))
            }
          />
        </Card>
      </div>
    </>
  );
}
