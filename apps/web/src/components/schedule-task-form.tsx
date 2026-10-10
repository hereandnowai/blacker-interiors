import { buttonClass, Field, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { addTask, saveTask } from "@/lib/schedule-actions";
import { SCHEDULE_DEPENDENCY_SLOTS, type ScheduleOptions, type ScheduleTask } from "@/lib/schedule";

export const SCHEDULE_ERRORS = [
  "name",
  "days",
  "date",
  "gap",
  "twice",
  "started",
  "order",
  "template",
  "templateName",
  "no_such_task",
  "no_such_contract",
  "no_such_payment_line",
  "contract_not_signed",
  "no_such_template",
  "schedule_cycle",
  "schedule_invalid",
  "schedule_full",
  "schedule_empty",
  "schedule_not_empty",
  "baseline_agreed",
  "template_name_taken",
  "progress_in_future",
  "generic",
] as const;

/**
 * The form a task of the schedule is written with: what it is, how many working days it takes, which tasks it
 * waits for (each with a gap in working days), a day it must not start before, and the payment of the contract
 * that falls due when it is finished. The dates are worked out on the server.
 */
export async function ScheduleTaskForm({
  slug,
  projectId,
  task,
  others,
  options,
}: {
  slug: string;
  projectId: string;
  /** Present when a task is changed. */
  task?: ScheduleTask;
  /** The project's other tasks, which this one can wait for. */
  others: Pick<ScheduleTask, "id" | "name">[];
  options: ScheduleOptions;
}) {
  const t = await getTranslations("schedule");
  const messages: Record<string, string> = {};
  for (const key of SCHEDULE_ERRORS) messages[key] = t(`errors.${key}`);
  const key = task?.id ?? "new";
  const waits = task?.dependsOn ?? [];
  const slots = Array.from(
    { length: Math.min(10, Math.max(SCHEDULE_DEPENDENCY_SLOTS, waits.length + 1)) },
    (_, i) => waits[i] ?? null,
  );
  const lines = options.contracts.flatMap((contract) =>
    contract.lines.map((line) => ({
      value: `${contract.id}:${String(line.index)}`,
      label: `${contract.number}: ${line.label}`,
    })),
  );
  const chosen = task?.payment ? `${task.payment.contractId}:${String(task.payment.line)}` : "";
  return (
    <ActionForm
      // Starts afresh with what was saved; keeps what was typed when it was refused.
      key={JSON.stringify([task?.name, task?.durationDays, task?.notBefore, waits, chosen, others.length])}
      action={task ? saveTask : addTask}
      messages={messages}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={projectId} />
      {task ? <input type="hidden" name="taskId" value={task.id} /> : null}
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.name")} htmlFor={`task-${key}-name`}>
          <input
            id={`task-${key}-name`}
            name="name"
            required
            maxLength={200}
            defaultValue={task?.name ?? ""}
            autoComplete="off"
            className={`${inputClass} w-72 max-w-full`}
          />
        </Field>
        <Field label={t("fields.days")} htmlFor={`task-${key}-days`}>
          <input
            id={`task-${key}-days`}
            name="durationDays"
            required
            inputMode="numeric"
            maxLength={4}
            defaultValue={task ? String(task.durationDays) : ""}
            autoComplete="off"
            dir="ltr"
            className={`${inputClass} w-28`}
          />
        </Field>
        <Field label={t("fields.notBefore")} htmlFor={`task-${key}-not-before`}>
          <input
            id={`task-${key}-not-before`}
            name="notBefore"
            type="date"
            defaultValue={task?.notBefore ?? ""}
            className={inputClass}
          />
        </Field>
      </div>
      <p className="-mt-1 text-sm text-ink-soft">{t("fields.daysNote")}</p>
      {others.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold text-ink">{t("fields.waitsFor")}</legend>
          {slots.map((slot, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                name="dependsOn"
                defaultValue={slot?.taskId ?? ""}
                aria-label={t("fields.waitsForN", { n: i + 1 })}
                className={`${inputClass} min-w-48 flex-1`}
              >
                <option value="">{t("fields.nothing")}</option>
                {others.map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.name}
                  </option>
                ))}
              </select>
              <input
                name="gapDays"
                inputMode="numeric"
                maxLength={3}
                defaultValue={slot && slot.gapDays > 0 ? String(slot.gapDays) : ""}
                autoComplete="off"
                dir="ltr"
                aria-label={t("fields.gapN", { n: i + 1 })}
                placeholder={t("fields.gapHint")}
                className={`${inputClass} w-40`}
              />
            </div>
          ))}
        </fieldset>
      ) : null}
      {lines.length > 0 ? (
        <Field label={t("fields.payment")} htmlFor={`task-${key}-payment`}>
          <select
            id={`task-${key}-payment`}
            name="payment"
            defaultValue={lines.some((line) => line.value === chosen) ? chosen : ""}
            className={`${inputClass} max-w-xl`}
          >
            <option value="">{t("fields.noPayment")}</option>
            {lines.map((line) => (
              <option key={line.value} value={line.value}>
                {line.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label={t("fields.notes")} htmlFor={`task-${key}-notes`}>
        <input
          id={`task-${key}-notes`}
          name="notes"
          maxLength={1000}
          defaultValue={task?.notes ?? ""}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      <div>
        <button type="submit" className={buttonClass(task ? "secondary" : "primary")}>
          {task ? t("saveTask") : t("addTask")}
        </button>
      </div>
    </ActionForm>
  );
}
