import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { PRODUCTION_STAGE_TONE, PRODUCTION_STAGES, type ProductionSummary } from "@/lib/production";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("production"))("title") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Production (PRD M12): the jobs on the factory floor and the stage each is at, newest first. What is planned or
 * on the floor is shown unless a stage, or everything, is asked for. Whoever runs production writes a new one.
 */
export default async function ProductionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ stage?: string; project?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/production`;
  const t = await getTranslations("production");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("production.read")) forbidden();
  const stage = PRODUCTION_STAGES.find((s) => s === asked.stage) ?? (asked.stage === "all" ? "all" : "");
  const project = UUID.test(asked.project ?? "") ? (asked.project ?? "") : "";
  const query = new URLSearchParams();
  if (stage === "") query.set("show", "open");
  else if (stage !== "all") query.set("stage", stage);
  if (project) query.set("projectId", project);
  const { items } = await apiFetch<{ items: ProductionSummary[] }>(`/production-orders?${query.toString()}`, {
    tenant: slug,
    returnTo: base,
  });
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const filtered = stage !== "" || project !== "";

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          me.permissions.includes("production.manage") ? (
            <Link
              href={`${base}/new${project ? `?project=${project}` : ""}`}
              className={buttonClass("primary")}
            >
              {t("addOne")}
            </Link>
          ) : undefined
        }
      />
      <form
        key={`${stage}|${project}`}
        role="search"
        method="get"
        className="mb-5 flex flex-wrap items-end gap-3"
      >
        {project ? <input type="hidden" name="project" value={project} /> : null}
        <Field label={t("stage")} htmlFor="production-stage">
          <select id="production-stage" name="stage" defaultValue={stage} className={inputClass}>
            <option value="">{t("openOnes")}</option>
            <option value="all">{t("allOnes")}</option>
            {PRODUCTION_STAGES.map((s) => (
              <option key={s} value={s}>
                {t(`stages.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {filtered ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {project && items[0] ? (
        <p className="mb-4 text-ink-soft">{t("ofProject", { name: items[0].project.name })}</p>
      ) : null}
      {items.length === 0 ? (
        <p className="text-muted">{t(filtered ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("order")}</Th>
              <Th>{t("fields.title")}</Th>
              <Th>{t("fields.project")}</Th>
              <Th>{t("fields.dueOn")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((order) => (
              <tr key={order.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${order.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi dir="ltr">{order.number}</bdi>
                    </Link>
                    <Badge tone={PRODUCTION_STAGE_TONE[order.stage]}>{t(`stages.${order.stage}`)}</Badge>
                  </span>
                </Td>
                <Td>{order.title}</Td>
                <Td>
                  {order.project.name}
                  {order.client ? <span className="block text-sm text-muted">{order.client}</span> : null}
                </Td>
                <Td>{date(order.dueOn)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
