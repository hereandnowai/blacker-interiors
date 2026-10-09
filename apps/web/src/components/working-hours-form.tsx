"use client";

import { buttonClass, Card, focusRing, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { useFormSubmit } from "@/lib/use-form-submit";
import { saveWorkingHours } from "@/lib/working-hours-actions";
import type { WorkingHoursField, WorkingHoursState } from "@/lib/working-hours-state";

export interface WorkingHoursFormProps {
  slug: string;
  initial: WorkingHoursState["values"];
  timezone: string;
  /** Monday to Sunday in the user's language. */
  weekdays: string[];
  /** Someone who may only read the settings sees the form switched off. */
  canEdit: boolean;
}

/** Working days, hours, holidays and the time allowed to answer a new lead. Works without JavaScript too. */
export function WorkingHoursForm(props: WorkingHoursFormProps) {
  const t = useTranslations("workingHours");
  const [state, action, pending] = useActionState<WorkingHoursState, FormData>(saveWorkingHours, {
    errors: {},
    values: props.initial,
    saved: false,
  });
  const submit = useFormSubmit(action);
  const error = (field: WorkingHoursField): string | undefined => {
    const key = state.errors[field];
    return key ? t(`errors.${key}`, { line: state.badLine ?? 0 }) : undefined;
  };
  const describedBy = (field: WorkingHoursField, hint: boolean): string | undefined =>
    [hint ? `wh-${field}-hint` : "", error(field) ? `wh-${field}-error` : ""].filter(Boolean).join(" ") ||
    undefined;
  const message = (field: WorkingHoursField) =>
    error(field) ? (
      <p id={`wh-${field}-error`} className="text-sm font-semibold text-bad">
        {error(field)}
      </p>
    ) : null;
  const label = "text-sm font-semibold text-ink";

  return (
    <form action={action} onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-5">
      <input type="hidden" name="slug" value={props.slug} />
      {state.errors.form ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${state.errors.form}`)}
        </p>
      ) : null}
      {state.saved ? (
        <p role="status" className="rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <fieldset disabled={!props.canEdit} className="flex flex-col gap-5">
        <Card className="flex flex-col gap-5">
          <fieldset aria-describedby={describedBy("days", false)} className="flex flex-col gap-1">
            <legend className={label}>{t("days")}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {props.weekdays.map((name, index) => (
                <label key={name} className="flex min-h-11 items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    name="days"
                    value={index + 1}
                    defaultChecked={state.values.days.includes(index + 1)}
                    className={`size-4 accent-accent ${focusRing}`}
                  />
                  {name}
                </label>
              ))}
            </div>
            {message("days")}
          </fieldset>
          <div className="grid gap-5 sm:grid-cols-2">
            {(["start", "end"] as const).map((field) => (
              <div key={field} className="flex flex-col gap-1">
                <label htmlFor={`wh-${field}`} className={label}>
                  {t(field)}
                </label>
                <input
                  id={`wh-${field}`}
                  name={field}
                  type="time"
                  required
                  defaultValue={state.values[field]}
                  aria-describedby={describedBy(field, false)}
                  aria-invalid={error(field) ? true : undefined}
                  className={inputClass}
                />
                {message(field)}
              </div>
            ))}
          </div>
          <p className="text-sm text-muted">{t("clockHint", { zone: props.timezone })}</p>
        </Card>
        <Card className="flex flex-col gap-1">
          <label htmlFor="wh-minutes" className={label}>
            {t("responseMinutes")}
          </label>
          <input
            id="wh-minutes"
            name="minutes"
            type="text"
            inputMode="numeric"
            maxLength={6}
            required
            defaultValue={state.values.minutes}
            aria-describedby={describedBy("minutes", true)}
            aria-invalid={error("minutes") ? true : undefined}
            className={`${inputClass} max-w-40`}
          />
          <p id="wh-minutes-hint" className="text-sm text-muted">
            {t("responseHint")} {t("appliesNote")}
          </p>
          {message("minutes")}
        </Card>
        <Card className="flex flex-col gap-1">
          <label htmlFor="wh-holidays" className={label}>
            {t("holidays")}
          </label>
          <textarea
            id="wh-holidays"
            name="holidays"
            rows={8}
            dir="ltr"
            defaultValue={state.values.holidays}
            aria-describedby={describedBy("holidays", true)}
            aria-invalid={error("holidays") ? true : undefined}
            className={`${inputClass} py-2 font-mono`}
          />
          <p id="wh-holidays-hint" className="text-sm text-muted">
            {t("holidaysHint")}
          </p>
          {message("holidays")}
        </Card>
        {props.canEdit ? (
          <button type="submit" disabled={pending} className={`${buttonClass("primary")} self-start`}>
            {t("save")}
          </button>
        ) : null}
      </fieldset>
    </form>
  );
}
