"use client";

import { buttonClass, focusRing, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useActionState, useState, useSyncExternalStore, type ReactNode } from "react";
import { MapPicker } from "@/components/map-picker";
import type { MapPoint, MapSettings } from "@/components/map-view";
import { saveActivity } from "@/lib/activity-actions";
import { useFormSubmit } from "@/lib/use-form-submit";
import { KINDS_WITH_PLACE, type ActivityField, type ActivityFormState } from "@/lib/activity-form-state";

export interface ActivityFormProps {
  slug: string;
  /** The lead or the project the form adds to. */
  target: { leadId: string } | { projectId: string };
  kinds: readonly string[];
  /** The workspace's time zone; the date and time field is on its clock. */
  timezone: string;
  /** Offered only to people who may give follow-ups to others; `me` is chosen to begin with. */
  members?: { userId: string; label: string }[];
  me: string;
  /** Present when maps are on: the place of a visit or meeting can then be marked on a map. */
  map?: { settings: MapSettings; start: MapPoint & { zoom: number } };
}

const subscribe = (): (() => void) => () => undefined;

/**
 * Logs a call, note, meeting, site visit, WhatsApp chat or e-mail on a lead, or plans one as a follow-up. The server
 * action returns the typed values and one message per field. Fields that do not apply to the chosen type are hidden
 * once the page is interactive; without JavaScript they all show and the server ignores the ones that do not apply.
 */
export function ActivityForm(props: ActivityFormProps) {
  const t = useTranslations("activities");
  const [state, action, pending] = useActionState<ActivityFormState, FormData>(saveActivity, {
    errors: {},
    values: {},
    saved: 0,
  });
  const submit = useFormSubmit(action);
  const interactive = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [kind, setKind] = useState(state.values.kind ?? props.kinds[0] ?? "call");
  const [mode, setMode] = useState(state.values.mode === "planned" ? "planned" : "done");
  const planned = mode === "planned" && kind !== "note";
  const v = (key: string): string => state.values[key] ?? "";
  const error = (field: ActivityField): string | undefined => {
    const key = state.errors[field];
    return key ? t(`errors.${key}`) : undefined;
  };

  const field = (
    name: ActivityField,
    label: string,
    control: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode,
    hint?: string,
  ) => {
    const id = `activity-${name}`;
    const message = error(name);
    const describedBy = [hint ? `${id}-hint` : "", message ? `${id}-error` : ""].filter(Boolean).join(" ");
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        {control({ id, describedBy: describedBy || undefined, invalid: Boolean(message) })}
        {hint ? (
          <p id={`${id}-hint`} className="text-sm text-muted">
            {hint}
          </p>
        ) : null}
        {message ? (
          <p id={`${id}-error`} className="text-sm font-semibold text-bad">
            {message}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <form key={state.saved} action={action} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={props.slug} />
      {"leadId" in props.target ? (
        <input type="hidden" name="leadId" value={props.target.leadId} />
      ) : (
        <input type="hidden" name="projectId" value={props.target.projectId} />
      )}
      <input type="hidden" name="tz" value={props.timezone} />
      {state.errors.form ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${state.errors.form}`)}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("kind", t("kind"), ({ id, describedBy, invalid }) => (
          <select
            id={id}
            name="kind"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
            }}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className={inputClass}
          >
            {props.kinds.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        ))}
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-semibold text-ink">{t("mode")}</legend>
          <div className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-1">
            {(["done", "planned"] as const).map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-2 text-ink">
                <input
                  type="radio"
                  name="mode"
                  value={m}
                  checked={m === "planned" ? planned : !planned}
                  disabled={m === "planned" && interactive && kind === "note"}
                  onChange={() => {
                    setMode(m);
                  }}
                  className={`size-4 accent-accent ${focusRing}`}
                />
                {t(m === "done" ? "modeDone" : "modePlanned")}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {field(
        "when",
        t("when"),
        ({ id, describedBy, invalid }) => (
          <input
            id={id}
            name="when"
            type="datetime-local"
            defaultValue={v("when")}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className={inputClass}
          />
        ),
        t("whenHint", { zone: props.timezone }),
      )}
      {field("summary", t("summary"), ({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          name="summary"
          rows={3}
          maxLength={5000}
          defaultValue={v("summary")}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={`${inputClass} py-2`}
        />
      ))}
      {!interactive || KINDS_WITH_PLACE.includes(kind)
        ? field(
            "place",
            t("place"),
            ({ id, describedBy, invalid }) => (
              <input
                id={id}
                name="place"
                type="text"
                maxLength={300}
                defaultValue={v("place")}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                autoComplete="off"
                className={inputClass}
              />
            ),
            t("placeHint"),
          )
        : null}
      {props.map && interactive && KINDS_WITH_PLACE.includes(kind) ? (
        <MapPicker
          settings={props.map.settings}
          start={props.map.start}
          initial={{ latitude: v("latitude"), longitude: v("longitude") }}
          error={error("coordinates")}
        />
      ) : null}
      {props.members && (!interactive || planned)
        ? field("assigneeUserId", t("assignee"), ({ id, describedBy, invalid }) => (
            <select
              id={id}
              name="assigneeUserId"
              defaultValue={v("assigneeUserId") || props.me}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              className={inputClass}
            >
              {props.members?.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.label}
                </option>
              ))}
            </select>
          ))
        : null}
      <button type="submit" disabled={pending} className={`${buttonClass("primary")} self-start`}>
        {t("save")}
      </button>
    </form>
  );
}
