import { LEAD_SOURCES, LEAD_STATUSES, scoreLevel } from "@designos/config";
import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  EmptyState,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { LeadsViewSwitch } from "@/components/leads-view-switch";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import {
  budgetText,
  memberLabel,
  propertyText,
  refLabel,
  type LeadPage,
  type Member,
  type Pipeline,
} from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("title") };
}

const STATUS_TONE = { open: "neutral", won: "good", lost: "bad" } as const;
const SCORE_TONE = { hot: "good", warm: "warn", cold: "neutral" } as const;

export default async function LeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    stageId?: string;
    source?: string;
    owner?: string;
    sort?: string;
    cursor?: string;
  }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/leads`;
  const t = await getTranslations("leads");
  const ts = await getTranslations("sources");
  const ti = await getTranslations("imports");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  const seesAll = me.permissions.includes("leads.read_all");

  const query = new URLSearchParams({ limit: "25" });
  const filters = new URLSearchParams();
  for (const key of ["q", "status", "stageId", "source", "owner"] as const) {
    const value = q[key]?.trim();
    if (value) {
      query.set(key, value);
      filters.set(key, value);
    }
  }
  // The order is not a filter: an empty list sorted by score is still "no leads yet".
  const byScore = q.sort === "score";
  if (byScore) query.set("sort", "score");
  if (q.cursor) query.set("cursor", q.cursor);
  const page = await apiFetch<LeadPage>(`/leads?${query.toString()}`, { tenant: slug, returnTo: base });
  const pipeline = await apiFetch<Pipeline>("/pipeline", { tenant: slug, returnTo: base });
  const membersResult = seesAll ? await rawApi<{ items: Member[] }>("/members", slug) : null;
  const members = membersResult?.status === 200 ? (membersResult.body as { items: Member[] }).items : [];
  const date = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const older = new URLSearchParams(filters);
  if (byScore) older.set("sort", "score");
  if (page.nextCursor) older.set("cursor", page.nextCursor);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            <LeadsViewSwitch slug={slug} current="list" />
            {seesAll ? (
              <Link href={`${base}/sources`} className={buttonClass("secondary")}>
                {ts("open")}
              </Link>
            ) : null}
            {me.permissions.includes("leads.assign") && me.permissions.includes("leads.write") ? (
              <Link href={`${base}/import`} className={buttonClass("secondary")}>
                {ti("open")}
              </Link>
            ) : null}
            {me.permissions.includes("leads.write") ? (
              <Link href={`${base}/new`} className={buttonClass("primary")}>
                {t("add")}
              </Link>
            ) : null}
          </>
        }
      />
      <form method="get" role="search" className="mb-6 flex flex-wrap items-end gap-4">
        <div className="min-w-56 flex-1">
          <Field label={t("search")} htmlFor="q">
            <input
              id="q"
              name="q"
              type="search"
              defaultValue={q.q ?? ""}
              placeholder={t("searchPlaceholder")}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("status")} htmlFor="status">
          <select id="status" name="status" defaultValue={q.status ?? ""} className={inputClass}>
            <option value="">{t("any")}</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("stage")} htmlFor="stageId">
          <select id="stageId" name="stageId" defaultValue={q.stageId ?? ""} className={inputClass}>
            <option value="">{t("any")}</option>
            {pipeline.stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {refLabel(stage, "stages", t)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("source")} htmlFor="source">
          <select id="source" name="source" defaultValue={q.source ?? ""} className={inputClass}>
            <option value="">{t("any")}</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`sources.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        {seesAll ? (
          <Field label={t("owner")} htmlFor="owner">
            <select id="owner" name="owner" defaultValue={q.owner ?? ""} className={inputClass}>
              <option value="">{t("any")}</option>
              <option value="me">{t("me")}</option>
              <option value="unassigned">{t("unassigned")}</option>
              {members
                .filter((m) => m.userId !== me.userId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {memberLabel(m)}
                  </option>
                ))}
            </select>
          </Field>
        ) : null}
        <Field label={t("sort")} htmlFor="sort">
          <select id="sort" name="sort" defaultValue={byScore ? "score" : ""} className={inputClass}>
            <option value="">{t("sortNewest")}</option>
            <option value="score">{t("sortScore")}</option>
          </select>
        </Field>
        <button type="submit" className={buttonClass("primary")}>
          {t("apply")}
        </button>
        <Link href={base} className={buttonClass("secondary")}>
          {t("reset")}
        </Link>
      </form>

      {page.items.length === 0 ? (
        <EmptyState>{filters.size > 0 || q.cursor ? t("emptyFiltered") : t("empty")}</EmptyState>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("name")}</Th>
              <Th>{t("contact")}</Th>
              <Th>{t("property")}</Th>
              <Th>{t("budget")}</Th>
              <Th>{t("source")}</Th>
              <Th>{t("owner")}</Th>
              <Th>{t("stage")}</Th>
              <Th>{t("score")}</Th>
              <Th>{t("added")}</Th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((lead) => (
              <tr key={lead.id}>
                <Td>
                  <Link
                    href={`${base}/${lead.id}`}
                    className={`rounded font-semibold text-accent underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {lead.name}
                  </Link>
                </Td>
                <Td>
                  {lead.phone ? <span dir="ltr">{lead.phone}</span> : null}
                  {lead.phone && lead.email ? <br /> : null}
                  {lead.email ? <span dir="ltr">{lead.email}</span> : null}
                </Td>
                <Td>{propertyText(lead)}</Td>
                <Td>{budgetText(lead, locale, t)}</Td>
                <Td>{t(`sources.${lead.source}`)}</Td>
                <Td>
                  {lead.owner ? (
                    memberLabel(lead.owner)
                  ) : (
                    <span className="text-muted">{t("unassigned")}</span>
                  )}
                </Td>
                <Td>
                  <Badge tone={STATUS_TONE[lead.status]}>{refLabel(lead.stage, "stages", t)}</Badge>
                </Td>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    {lead.score}
                    <Badge tone={SCORE_TONE[scoreLevel(lead.score)]}>
                      {t(`scoreLevels.${scoreLevel(lead.score)}`)}
                    </Badge>
                  </span>
                </Td>
                <Td>
                  <time dateTime={lead.createdAt}>{date.format(new Date(lead.createdAt))}</time>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {page.nextCursor ? (
        <Link href={`${base}?${older.toString()}`} className={`${buttonClass("secondary")} mt-6`}>
          {t(byScore ? "more" : "older")}
        </Link>
      ) : null}
    </>
  );
}
