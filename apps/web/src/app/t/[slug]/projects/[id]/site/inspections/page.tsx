import { randomUUID } from "node:crypto";
import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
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
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { removeChecklist, saveChecklist, startInspection } from "@/lib/inspection-actions";
import { INSPECTION_ERRORS, type InspectionList, type InspectionTemplates } from "@/lib/inspections";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("inspections"))("title") };
}

/**
 * A project's inspections (PRD M13; P5-Q18): each started from a checklist, with how many points passed, failed
 * and are still to be looked at. Whoever is on site starts one; whoever inspects keeps the checklists.
 */
export default async function InspectionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ checklist?: string }>;
}) {
  const { slug, id } = await params;
  const asked = await searchParams;
  const site = `/t/${slug}/projects/${id}/site`;
  const base = `${site}/inspections`;
  const t = await getTranslations("inspections");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("site.read")) forbidden();
  const [list, templates] = await Promise.all([
    apiFetch<InspectionList>(`/projects/${encodeURIComponent(id)}/inspections`, {
      tenant: slug,
      returnTo: base,
    }),
    apiFetch<InspectionTemplates>("/inspection-templates", { tenant: slug, returnTo: base }),
  ]);
  const messages: Record<string, string> = {};
  for (const key of INSPECTION_ERRORS) messages[key] = t(`errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={list.project.id} />
    </>
  );
  const own = templates.items.filter((template) => template.id !== "starter");

  return (
    <>
      <Link
        href={site}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToSite")}
      </Link>
      <PageHeader title={t("title")} description={list.project.name} />
      <div className="flex flex-col gap-6">
        {list.items.length === 0 ? (
          <p className="text-muted">{t("empty")}</p>
        ) : (
          <Table caption={t("title")}>
            <thead>
              <tr>
                <Th>{t("inspection")}</Th>
                <Th>{t("on")}</Th>
                <Th>{t("found")}</Th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((inspection) => (
                <tr key={inspection.id}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`${base}/${inspection.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {inspection.title}
                      </Link>
                      <Badge tone={inspection.status === "done" ? "good" : "warn"}>
                        {t(`statuses.${inspection.status}`)}
                      </Badge>
                    </span>
                  </Td>
                  <Td>{date(inspection.inspectedOn)}</Td>
                  <Td>{t("counts", inspection.counts)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {list.canStart ? (
          <Card aria-labelledby="inspection-start" className="max-w-3xl">
            <h2 id="inspection-start" className="mb-3 text-lg font-bold text-ink">
              {t("start.title")}
            </h2>
            <ActionForm
              action={startInspection}
              messages={messages}
              className="flex flex-wrap items-end gap-3"
            >
              {hidden}
              <input type="hidden" name="newId" value={randomUUID()} />
              <Field label={t("start.checklist")} htmlFor="inspection-template">
                <select
                  id="inspection-template"
                  name="templateId"
                  defaultValue={templates.items[0]?.id ?? "starter"}
                  className={inputClass}
                >
                  {templates.items.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name ?? t("starterName")} ({t("pointCount", { count: template.pointCount })})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("on")} htmlFor="inspection-date">
                <input
                  id="inspection-date"
                  name="inspectedOn"
                  type="date"
                  max={list.today}
                  defaultValue={list.today}
                  className={inputClass}
                />
              </Field>
              <button type="submit" className={buttonClass("primary")}>
                {t("start.submit")}
              </button>
            </ActionForm>
          </Card>
        ) : null}

        {templates.canManage ? (
          <section
            id="checklists"
            aria-labelledby="inspection-checklists"
            className="flex max-w-3xl flex-col gap-3"
          >
            <h2 id="inspection-checklists" className="text-lg font-bold text-ink">
              {t("checklists.title")}
            </h2>
            <p className="text-ink-soft">{t("checklists.intro")}</p>
            {asked.checklist === "saved" ? (
              <p role="status" className="rounded-lg bg-good-tint p-3 font-semibold text-good">
                {t("checklists.saved")}
              </p>
            ) : null}
            {[...own, null].map((template) => (
              <details key={template?.id ?? "new"} className="rounded-xl border border-line bg-surface p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {template ? template.name : t("checklists.add")}
                </summary>
                <ActionForm
                  key={JSON.stringify(template?.points ?? [])}
                  action={saveChecklist}
                  messages={messages}
                  className="mt-3 flex flex-col gap-3"
                >
                  {hidden}
                  {template ? <input type="hidden" name="templateId" value={template.id} /> : null}
                  <Field label={t("checklists.name")} htmlFor={`checklist-${template?.id ?? "new"}-name`}>
                    <input
                      id={`checklist-${template?.id ?? "new"}-name`}
                      name="name"
                      required
                      maxLength={120}
                      defaultValue={template?.name ?? ""}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                  <Field label={t("checklists.points")} htmlFor={`checklist-${template?.id ?? "new"}-points`}>
                    <textarea
                      id={`checklist-${template?.id ?? "new"}-points`}
                      name="points"
                      required
                      rows={6}
                      defaultValue={(template?.points ?? []).join("\n")}
                      className={inputClass}
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("checklists.save")}
                    </button>
                  </div>
                </ActionForm>
                {template ? (
                  <ActionForm action={removeChecklist} messages={messages} className="mt-2">
                    {hidden}
                    <input type="hidden" name="templateId" value={template.id} />
                    <button
                      type="submit"
                      aria-label={t("checklists.removeNamed", { name: template.name ?? "" })}
                      className={buttonClass("ghost")}
                    >
                      {t("checklists.remove")}
                    </button>
                  </ActionForm>
                ) : null}
              </details>
            ))}
          </section>
        ) : null}
      </div>
    </>
  );
}
