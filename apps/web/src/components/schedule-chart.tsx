import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, Table, Td, Th } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import type { Schedule, ScheduleTask } from "@/lib/schedule";

const DAY = 86_400_000;
const dayOf = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY;

/** The colour of a task's bar: finished, late, under way, or still to come. */
const tone = (task: ScheduleTask): string =>
  task.state === "done"
    ? "bg-good"
    : task.late
      ? "bg-bad"
      : task.state === "in_progress"
        ? "bg-accent"
        : "bg-ink-soft";

/**
 * The schedule as a Gantt chart (PRD M13), drawn here from the dates the server worked out. It is a table: every
 * date is in a cell, in words, for whoever reads rather than looks; the bars beside them only show the same
 * dates. Each bar sits on the plan as it stands; the thin bar under it is the plan as it was agreed.
 */
export async function ScheduleChart({ schedule, locale }: { schedule: Schedule; locale: Locale }) {
  const t = await getTranslations("schedule");
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const days = schedule.tasks.flatMap((task) =>
    [task.start, task.end, task.baselineStart, task.baselineEnd]
      .filter((d): d is string => d !== null)
      .map(dayOf),
  );
  const first = Math.min(...days);
  const span = Math.max(...days) - first + 1;
  // Where a day sits along the chart, and how wide a stretch of days is, in percent of its width.
  const at = (iso: string): string => `${String(((dayOf(iso) - first) / span) * 100)}%`;
  const wide = (from: string, to: string): string =>
    `${String(((dayOf(to) - dayOf(from) + 1) / span) * 100)}%`;
  const today = dayOf(schedule.today);
  const todayAt =
    today >= first && today < first + span ? `${String(((today - first + 0.5) / span) * 100)}%` : null;
  const slip = (days: number | null): { text: string; tone: "good" | "bad" | "neutral" } | null =>
    days === null
      ? null
      : days > 0
        ? { text: t("slip.late", { days }), tone: "bad" }
        : days < 0
          ? { text: t("slip.early", { days: -days }), tone: "good" }
          : { text: t("slip.onPlan"), tone: "neutral" };

  return (
    <>
      <Table caption={t("chart.caption")}>
        <thead>
          <tr>
            <Th>{t("chart.task")}</Th>
            <Th>{t("chart.days")}</Th>
            <Th>{t("chart.start")}</Th>
            <Th>{t("chart.end")}</Th>
            <Th>{t("chart.agreedEnd")}</Th>
            <Th className="min-w-72 border-b border-line bg-ground px-4 py-3 text-start font-semibold text-ink-soft">
              <span className="flex justify-between gap-4">
                <span>{date(new Date(first * DAY).toISOString().slice(0, 10))}</span>
                <span>{date(new Date((first + span - 1) * DAY).toISOString().slice(0, 10))}</span>
              </span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {schedule.tasks.map((task) => {
            const moved = slip(task.slipDays);
            return (
              <tr key={task.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{task.name}</span>
                    {task.milestone ? <Badge>{t("milestone")}</Badge> : null}
                    <Badge
                      tone={
                        task.state === "done" ? "good" : task.state === "in_progress" ? "warn" : "neutral"
                      }
                    >
                      {t(`states.${task.state}`)}
                    </Badge>
                    {task.late ? <Badge tone="bad">{t("late")}</Badge> : null}
                  </span>
                  {task.dependsOn.length > 0 ? (
                    <span className="block text-sm text-muted">
                      {t("waitsFor", {
                        tasks: task.dependsOn
                          .map((dep) =>
                            dep.gapDays > 0 ? t("withGap", { name: dep.name, days: dep.gapDays }) : dep.name,
                          )
                          .join(", "),
                      })}
                    </span>
                  ) : null}
                  {task.payment ? (
                    <span className="block text-sm text-muted">
                      {t("paymentOn", { line: task.payment.label })}
                    </span>
                  ) : null}
                </Td>
                <Td>{task.milestone ? "" : <bdi dir="ltr">{task.durationDays}</bdi>}</Td>
                <Td>{date(task.start)}</Td>
                <Td>{date(task.end)}</Td>
                <Td>
                  {date(task.baselineEnd)}
                  {moved ? (
                    <span
                      className={`block text-sm ${moved.tone === "bad" ? "font-semibold text-bad" : moved.tone === "good" ? "text-good" : "text-muted"}`}
                    >
                      {moved.text}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <div aria-hidden="true" className="relative h-8 min-w-64">
                    {todayAt ? (
                      <span
                        className="absolute inset-y-0 w-px bg-bad"
                        style={{ insetInlineStart: todayAt }}
                      />
                    ) : null}
                    {task.baselineStart && task.baselineEnd ? (
                      <span
                        className="absolute bottom-0.5 h-1.5 rounded-sm bg-line-strong"
                        style={{
                          insetInlineStart: at(task.baselineStart),
                          width: task.milestone ? "0.375rem" : wide(task.baselineStart, task.baselineEnd),
                        }}
                      />
                    ) : null}
                    {task.milestone ? (
                      <span
                        className={`absolute top-1 size-3.5 rotate-45 ${tone(task)}`}
                        style={{ insetInlineStart: `calc(${at(task.end)} - 0.25rem)` }}
                      />
                    ) : (
                      <span
                        className={`absolute top-1 h-3.5 rounded-sm ${tone(task)}`}
                        style={{ insetInlineStart: at(task.start), width: wide(task.start, task.end) }}
                      />
                    )}
                  </div>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <ul
        aria-label={t("chart.legend")}
        className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft"
      >
        {(
          [
            ["bg-ink-soft", "not_started"],
            ["bg-accent", "in_progress"],
            ["bg-good", "done"],
            ["bg-bad", "late"],
            ["bg-line-strong", "agreed"],
          ] as const
        ).map(([colour, key]) => (
          <li key={key} className="flex items-center gap-2">
            <span aria-hidden="true" className={`inline-block h-3 w-5 rounded-sm ${colour}`} />
            {t(`chart.keys.${key}`)}
          </li>
        ))}
      </ul>
    </>
  );
}
