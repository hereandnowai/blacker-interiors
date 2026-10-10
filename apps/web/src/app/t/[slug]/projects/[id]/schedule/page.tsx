import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { ScheduleChart } from "@/components/schedule-chart";
import { SCHEDULE_ERRORS, ScheduleTaskForm } from "@/components/schedule-task-form";
import { apiFetch, getMe } from "@/lib/api";
import {
  agreePlan,
  removeTask,
  removeTemplate,
  saveAsTemplate,
  saveProgress,
  setScheduleStart,
  startFromTemplate,
} from "@/lib/schedule-actions";
import type { Schedule, ScheduleOptions, ScheduleTemplates } from "@/lib/schedule";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("schedule"))("title") };
}

/**
 * A project's schedule (PRD M13): its tasks with their dates as a Gantt chart, the plan as it was agreed beside
 * the plan as it stands, and what really happened. Every date comes from the API, which has it from the engine:
 * a task follows what it waits for, in the workspace's working days. Whoever runs the project writes the plan;
 * whoever is on site records the days tasks really started and finished.
 */
export default async function SchedulePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const back = `/t/${slug}/projects/${id}`;
  const returnTo = `${back}/schedule`;
  const t = await getTranslations("schedule");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("schedule.read")) forbidden();
  const schedule = await apiFetch<Schedule>(`/projects/${encodeURIComponent(id)}/schedule`, {
    tenant: slug,
    returnTo,
  });
  const can = (step: Schedule["actions"][number]): boolean => schedule.actions.includes(step);
  const projectId = schedule.project.id;
  const [templates, options] = can("plan")
    ? await Promise.all([
        apiFetch<ScheduleTemplates>("/schedule-templates", { tenant: slug, returnTo }),
        apiFetch<ScheduleOptions>(`/projects/${projectId}/schedule/options`, { tenant: slug, returnTo }),
      ])
    : [{ items: [] }, { contracts: [] }];
  const messages: Record<string, string> = {};
  for (const key of SCHEDULE_ERRORS) messages[key] = t(`errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={projectId} />
    </>
  );
  const slip = schedule.slipDays;
  const facts: [string, string][] = [
    ...(schedule.startOn ? ([[t("facts.start"), date(schedule.startOn)]] as [string, string][]) : []),
    ...(schedule.end ? ([[t("facts.end"), date(schedule.end)]] as [string, string][]) : []),
    ...(schedule.baselineEnd
      ? ([[t("facts.agreedEnd"), date(schedule.baselineEnd)]] as [string, string][])
      : []),
  ];
  const own = templates.items.filter((template) => template.id !== "starter");

  return (
    <>
      <Link
        href={back}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={schedule.project.name} />
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="schedule-plan" className="flex max-w-3xl flex-col gap-3">
          <h2 id="schedule-plan" className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink">
            {t("plan.title")}
            {slip === null ? null : slip > 0 ? (
              <Badge tone="bad">{t("slip.late", { days: slip })}</Badge>
            ) : slip < 0 ? (
              <Badge tone="good">{t("slip.early", { days: -slip })}</Badge>
            ) : (
              <Badge tone="good">{t("slip.onPlan")}</Badge>
            )}
          </h2>
          {facts.length === 0 ? (
            <p className="text-muted">{t("plan.none")}</p>
          ) : (
            <dl className="flex flex-col gap-1">
              {facts.map(([label, value]) => (
                <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                  <dt className="w-56 text-ink-soft">{label}</dt>
                  <dd className="min-w-0 flex-1">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-sm text-ink-soft">
            {schedule.baselinedAt ? t("plan.agreed") : schedule.tasks.length > 0 ? t("plan.notAgreed") : ""}
          </p>
          {can("baseline") ? (
            <ActionForm action={agreePlan} messages={messages}>
              {hidden}
              <button type="submit" className={buttonClass("primary")}>
                {t("plan.agree")}
              </button>
            </ActionForm>
          ) : null}
          {can("plan") && schedule.startOn ? (
            <details>
              <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                {t("plan.changeStart")}
              </summary>
              <ActionForm
                key={schedule.startOn}
                action={setScheduleStart}
                messages={messages}
                className="mt-3 flex flex-wrap items-end gap-3"
              >
                {hidden}
                <Field label={t("facts.start")} htmlFor="schedule-start">
                  <input
                    id="schedule-start"
                    name="startOn"
                    type="date"
                    required
                    defaultValue={schedule.startOn}
                    className={inputClass}
                  />
                </Field>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("plan.saveStart")}
                </button>
              </ActionForm>
            </details>
          ) : null}
        </Card>

        {schedule.tasks.length === 0 && can("plan") ? (
          <Card aria-labelledby="schedule-from-template" className="max-w-3xl">
            <h2 id="schedule-from-template" className="mb-2 text-lg font-bold text-ink">
              {t("template.startTitle")}
            </h2>
            <p className="mb-3 text-ink-soft">{t("template.startIntro")}</p>
            <ActionForm
              action={startFromTemplate}
              messages={messages}
              className="flex flex-wrap items-end gap-3"
            >
              {hidden}
              <Field label={t("template.which")} htmlFor="schedule-template">
                <select
                  id="schedule-template"
                  name="templateId"
                  defaultValue="starter"
                  className={inputClass}
                >
                  {templates.items.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name ?? t("template.starter")} (
                      {t("template.tasks", { count: template.tasks })})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("facts.start")} htmlFor="schedule-template-start">
                <input
                  id="schedule-template-start"
                  name="startOn"
                  type="date"
                  required
                  defaultValue={schedule.startOn ?? schedule.today}
                  className={inputClass}
                />
              </Field>
              <button type="submit" className={buttonClass("primary")}>
                {t("template.start")}
              </button>
            </ActionForm>
          </Card>
        ) : null}

        {schedule.tasks.length > 0 ? (
          <section aria-labelledby="schedule-chart">
            <h2 id="schedule-chart" className="mb-2 text-lg font-bold text-ink">
              {t("chart.title")}
            </h2>
            <ScheduleChart schedule={schedule} locale={locale} />
          </section>
        ) : null}

        {schedule.tasks.length > 0 && (can("plan") || can("progress")) ? (
          <section aria-labelledby="schedule-tasks" className="max-w-4xl">
            <h2 id="schedule-tasks" className="mb-2 text-lg font-bold text-ink">
              {t("tasks.title")}
            </h2>
            <p className="mb-3 text-ink-soft">{t(can("plan") ? "tasks.introPlan" : "tasks.introProgress")}</p>
            <ul className="flex flex-col gap-2">
              {schedule.tasks.map((task) => (
                <li key={task.id}>
                  <details className="rounded-xl border border-line bg-surface p-4">
                    <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                      {task.name}
                    </summary>
                    <div className="mt-3 flex flex-col gap-5">
                      {can("progress") ? (
                        <ActionForm
                          key={`${task.actualStart ?? ""}|${task.actualEnd ?? ""}`}
                          action={saveProgress}
                          messages={messages}
                          className="flex flex-col gap-3"
                        >
                          {hidden}
                          <input type="hidden" name="taskId" value={task.id} />
                          <p className="text-sm text-ink-soft">{t("progress.intro")}</p>
                          <div className="flex flex-wrap items-end gap-3">
                            <Field label={t("progress.started")} htmlFor={`progress-${task.id}-start`}>
                              <input
                                id={`progress-${task.id}-start`}
                                name="actualStart"
                                type="date"
                                max={schedule.today}
                                defaultValue={task.actualStart ?? ""}
                                className={inputClass}
                              />
                            </Field>
                            <Field label={t("progress.finished")} htmlFor={`progress-${task.id}-end`}>
                              <input
                                id={`progress-${task.id}-end`}
                                name="actualEnd"
                                type="date"
                                max={schedule.today}
                                defaultValue={task.actualEnd ?? ""}
                                className={inputClass}
                              />
                            </Field>
                            <button type="submit" className={buttonClass("secondary")}>
                              {t("progress.save")}
                            </button>
                          </div>
                        </ActionForm>
                      ) : null}
                      {can("plan") ? (
                        <>
                          <ScheduleTaskForm
                            slug={slug}
                            projectId={projectId}
                            task={task}
                            others={schedule.tasks.filter((other) => other.id !== task.id)}
                            options={options}
                          />
                          <ActionForm action={removeTask} messages={messages}>
                            {hidden}
                            <input type="hidden" name="taskId" value={task.id} />
                            <button
                              type="submit"
                              aria-label={t("removeTaskNamed", { name: task.name })}
                              className={buttonClass("ghost")}
                            >
                              {t("removeTask")}
                            </button>
                          </ActionForm>
                        </>
                      ) : null}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {can("plan") ? (
          <Card aria-labelledby="schedule-add" className="max-w-4xl">
            <h2 id="schedule-add" className="mb-3 text-lg font-bold text-ink">
              {t("addTitle")}
            </h2>
            <ScheduleTaskForm slug={slug} projectId={projectId} others={schedule.tasks} options={options} />
          </Card>
        ) : null}

        {can("plan") && (can("template") || own.length > 0) ? (
          <Card aria-labelledby="schedule-templates" className="flex max-w-3xl flex-col gap-3">
            <h2 id="schedule-templates" className="text-lg font-bold text-ink">
              {t("template.title")}
            </h2>
            {can("template") ? (
              <ActionForm
                key={String(own.length)}
                action={saveAsTemplate}
                messages={messages}
                className="flex flex-wrap items-end gap-3"
              >
                {hidden}
                <Field label={t("template.name")} htmlFor="schedule-template-name">
                  <input
                    id="schedule-template-name"
                    name="templateName"
                    required
                    maxLength={120}
                    autoComplete="off"
                    className={`${inputClass} w-72 max-w-full`}
                  />
                </Field>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("template.save")}
                </button>
              </ActionForm>
            ) : null}
            <p className="text-sm text-ink-soft">{t("template.saveNote")}</p>
            {own.length > 0 ? (
              <ul className="flex flex-col">
                {own.map((template) => (
                  <li
                    key={template.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-2 first:border-t-0"
                  >
                    <span className="text-ink">
                      {template.name}{" "}
                      <span className="text-sm text-muted">
                        ({t("template.tasks", { count: template.tasks })})
                      </span>
                    </span>
                    <ActionForm action={removeTemplate} messages={messages}>
                      {hidden}
                      <input type="hidden" name="templateId" value={template.id} />
                      <button
                        type="submit"
                        aria-label={t("template.removeNamed", { name: template.name ?? "" })}
                        className={buttonClass("ghost")}
                      >
                        {t("template.remove")}
                      </button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        ) : null}
      </div>
    </>
  );
}
