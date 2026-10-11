"use client";

import { buttonClass, Field, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { savePlanRooms } from "@/lib/floor-plan-actions";
import {
  PLAN_ROWS_MAX,
  PLAN_ROWS_START,
  PLAN_ROWS_STEP,
  type LengthUnitCode,
  type PlanFormState,
  type PlanRoomRow,
} from "@/lib/floor-plans";
import { useFormSubmit } from "@/lib/use-form-submit";

const FIELD_OF = { name: "roomName", type: "roomType", width: "roomWidth", length: "roomLength" } as const;

/**
 * The room list of a floor plan (PRD M3 "room list form"): a name for the plan, and line by line a room, what
 * kind of room it is and its two sizes, written as the drawing states them. The server reads the list and says
 * line by line what it cannot read; the lines keep what was typed. A list without rooms starts a blank plan.
 */
export function PlanRoomsForm({
  slug,
  projectId,
  planId,
  name,
  rows,
  roomTypes,
  lengthUnit,
  reading,
  fromVisit,
}: {
  slug: string;
  projectId: string;
  /** The plan whose list is typed again; none for a new plan. */
  planId?: string;
  name: string;
  rows: PlanRoomRow[];
  roomTypes: string[];
  lengthUnit: LengthUnitCode;
  /**
   * Set when the lines are what AI read from the plan's drawing: the plan made from them says so until a person
   * verifies it. `unsure` are the lines to look at twice.
   */
  reading?: { unsure: number[]; unsureLabel: string; saveLabel: string };
  /**
   * A new plan only: the lines began as what the project's client gave on the public plan page. The server then
   * reads bare numbers as theirs were read, and keeps the plan they sent with the new plan.
   */
  fromVisit?: boolean;
}) {
  const t = useTranslations("plans");
  const [state, dispatch, pending] = useActionState<PlanFormState, FormData>(savePlanRooms, {});
  const submit = useFormSubmit(dispatch);
  const [count, setCount] = useState(
    Math.min(PLAN_ROWS_MAX, Math.max(PLAN_ROWS_START, rows.length + PLAN_ROWS_STEP)),
  );
  const wrong = new Set((state.problems ?? []).map((p) => `${String(p.index)}:${p.field}`));
  const known = [
    "name",
    "room_list_invalid",
    "room_list_empty",
    "plan_not_from_list",
    "plan_has_rooms",
    "no_reading",
    "rooms_in_use",
    "no_visit",
  ];
  const unsure = new Set(reading?.unsure ?? []);
  const id = planId ?? "new";

  return (
    <form action={dispatch} onSubmit={submit} aria-busy={pending} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={projectId} />
      {planId ? <input type="hidden" name="planId" value={planId} /> : null}
      {reading ? <input type="hidden" name="from" value="reading" /> : null}
      {fromVisit && !planId ? <input type="hidden" name="from" value="visit" /> : null}
      {state.error ? (
        <div role="alert" className="rounded-lg bg-bad-tint p-3 text-sm text-bad">
          <p className="font-semibold">
            {t(`errors.${known.includes(state.error) ? state.error : "generic"}`)}
          </p>
          {(state.problems ?? []).length > 0 ? (
            <ul className="mt-1 list-disc ps-5">
              {(state.problems ?? []).map((p) => (
                <li key={`${String(p.index)}:${p.field}`}>
                  {t("errors.line", {
                    n: p.index + 1,
                    field: t(`errors.fields.${p.field}`),
                    why: t.has(`errors.whys.${p.code}`) ? t(`errors.whys.${p.code}`) : t("errors.whys.other"),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="max-w-md">
        <Field label={t("form.name")} htmlFor={`plan-${id}-name`}>
          <input
            id={`plan-${id}-name`}
            name="name"
            required
            maxLength={120}
            defaultValue={name}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-lg font-bold text-ink">{t("form.rooms")}</legend>
        <p className="mb-2 max-w-3xl text-ink-soft">
          {t("form.hint", { unit: t(`form.lengthUnits.${lengthUnit}`) })}
        </p>
        {Array.from({ length: count }, (_, i) => {
          const row = rows[i];
          const n = i + 1;
          const bad = (field: keyof typeof FIELD_OF): boolean => wrong.has(`${String(i)}:${field}`);
          return (
            <div
              key={i}
              className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
            >
              <span aria-hidden="true" className="w-6 text-end text-sm text-muted">
                {n}
              </span>
              <input
                name={FIELD_OF.name}
                maxLength={120}
                defaultValue={row?.name ?? ""}
                autoComplete="off"
                aria-label={t("form.fields.name", { n })}
                aria-invalid={bad("name") || undefined}
                placeholder={t("form.cols.name")}
                className={`${inputClass} min-w-40 flex-1`}
              />
              <select
                name={FIELD_OF.type}
                defaultValue={row?.type ?? "bedroom"}
                aria-label={t("form.fields.type", { n })}
                aria-invalid={bad("type") || undefined}
                className={`${inputClass} w-44`}
              >
                {roomTypes.map((type) => (
                  <option key={type} value={type}>
                    {t.has(`roomTypes.${type}`) ? t(`roomTypes.${type}`) : type}
                  </option>
                ))}
              </select>
              <input
                name={FIELD_OF.width}
                maxLength={40}
                defaultValue={row?.width ?? ""}
                autoComplete="off"
                dir="ltr"
                aria-label={t("form.fields.width", { n })}
                aria-invalid={bad("width") || undefined}
                placeholder={t("form.cols.width")}
                className={`${inputClass} w-32`}
              />
              <input
                name={FIELD_OF.length}
                maxLength={40}
                defaultValue={row?.length ?? ""}
                autoComplete="off"
                dir="ltr"
                aria-label={t("form.fields.length", { n })}
                aria-invalid={bad("length") || undefined}
                placeholder={t("form.cols.length")}
                className={`${inputClass} w-32`}
              />
              {unsure.has(i) ? (
                <span data-unsure className="rounded bg-warn-tint px-2 py-1 text-sm font-semibold text-ink">
                  {reading?.unsureLabel}
                </span>
              ) : null}
            </div>
          );
        })}
        {count < PLAN_ROWS_MAX ? (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => {
                setCount((now) => Math.min(PLAN_ROWS_MAX, now + PLAN_ROWS_STEP));
              }}
              className={buttonClass("ghost")}
            >
              {t("form.more")}
            </button>
          </div>
        ) : null}
      </fieldset>
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {reading ? reading.saveLabel : t(planId ? "form.saveRooms" : "form.save")}
        </button>
      </div>
    </form>
  );
}
