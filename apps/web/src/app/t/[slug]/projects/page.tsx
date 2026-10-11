import { PROJECT_STATUSES } from "@designos/config";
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
import { apiFetch, getMe } from "@/lib/api";
import { PROJECT_STATUS_TONE, projectBudget, propertyAddress, type ProjectPage } from "@/lib/projects";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("projects"))("title") };
}

/** The projects the user may see (those they are on, or all of them), newest first (PRD M2). */
export default async function ProjectsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; status?: string; cursor?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/projects`;
  const t = await getTranslations("projects");
  const locale = (await getLocale()) as Locale;
  const query = new URLSearchParams({ limit: "25" });
  const filters = new URLSearchParams();
  for (const key of ["q", "status"] as const) {
    const value = q[key]?.trim();
    if (value) {
      query.set(key, value);
      filters.set(key, value);
    }
  }
  if (q.cursor) query.set("cursor", q.cursor);
  const me = await getMe(slug, base);
  const page = await apiFetch<ProjectPage>(`/projects?${query.toString()}`, { tenant: slug, returnTo: base });
  const date = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const older = new URLSearchParams(filters);
  if (page.nextCursor) older.set("cursor", page.nextCursor);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          me.permissions.includes("projects.write") && me.permissions.includes("clients.read") ? (
            <Link href={`${base}/new`} className={buttonClass("primary")}>
              {t("addProject")}
            </Link>
          ) : undefined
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
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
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
              <Th>{t("client")}</Th>
              <Th>{t("property")}</Th>
              <Th>{t("budget")}</Th>
              <Th>{t("status")}</Th>
              <Th>{t("teamCount")}</Th>
              <Th>{t("added")}</Th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((project) => (
              <tr key={project.id}>
                <Td>
                  <Link
                    href={`${base}/${project.id}`}
                    className={`rounded font-semibold text-accent underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {project.name}
                  </Link>
                </Td>
                <Td>{project.client.name}</Td>
                <Td>
                  {project.property
                    ? [
                        project.property.configuration,
                        project.property.label ?? propertyAddress(project.property),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : ""}
                </Td>
                <Td>{projectBudget(project, locale, t)}</Td>
                <Td>
                  <Badge tone={PROJECT_STATUS_TONE[project.status]}>{t(`statuses.${project.status}`)}</Badge>
                </Td>
                <Td>{project.members}</Td>
                <Td>
                  <time dateTime={project.createdAt}>{date.format(new Date(project.createdAt))}</time>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {page.nextCursor ? (
        <Link href={`${base}?${older.toString()}`} className={`${buttonClass("secondary")} mt-6`}>
          {t("older")}
        </Link>
      ) : null}
    </>
  );
}
