"use client";

import { buttonClass, Card, inputClass } from "@designos/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, type ReactNode } from "react";
import { saveLead } from "@/lib/lead-actions";
import { useFormSubmit } from "@/lib/use-form-submit";
import type { LeadField, LeadFormState } from "@/lib/lead-form-state";

export interface LeadFormProps {
  slug: string;
  /** Present when editing. */
  id?: string;
  initial: Record<string, string>;
  currency: string;
  sources: readonly string[];
  propertyTypes: readonly string[];
  /** Offered only to people who may assign leads. */
  members?: { userId: string; label: string }[];
  /** The workspace assigns new leads by its own rules: leaving the owner empty then means "assign automatically". */
  autoAssign?: boolean;
  cancelHref: string;
}

/**
 * Add and edit form for a lead. The server action returns the typed values and one message per field, so nothing is
 * lost when something needs fixing. Works without JavaScript too: the form then posts and the page re-renders.
 */
export function LeadForm(props: LeadFormProps) {
  const t = useTranslations("leads");
  const [state, action, pending] = useActionState<LeadFormState, FormData>(saveLead, {
    errors: {},
    values: props.initial,
  });
  const submit = useFormSubmit(action);
  const v = (key: string): string => state.values[key] ?? "";
  const error = (field: LeadField): string | undefined => {
    const key = state.errors[field];
    return key ? t(`errors.${key}`) : undefined;
  };

  const field = (
    name: LeadField,
    label: string,
    control: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode,
    hint?: string,
  ) => {
    const id = `lead-${name}`;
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
  const text = (
    name: LeadField,
    label: string,
    extra: {
      type?: string;
      inputMode?: "tel" | "email" | "decimal";
      hint?: string;
      required?: boolean;
      maxLength?: number;
    } = {},
  ) =>
    field(
      name,
      label,
      ({ id, describedBy, invalid }) => (
        <input
          id={id}
          name={name}
          type={extra.type ?? "text"}
          inputMode={extra.inputMode}
          defaultValue={v(name)}
          required={extra.required}
          maxLength={extra.maxLength}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          className={inputClass}
        />
      ),
      extra.hint,
    );
  const select = (
    name: string,
    label: string,
    options: { value: string; label: string }[],
    blank?: string,
  ) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`lead-${name}`} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <select id={`lead-${name}`} name={name} defaultValue={v(name)} className={inputClass}>
        {blank !== undefined ? <option value="">{blank}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {name === "ownerUserId" && error("ownerUserId") ? (
        <p className="text-sm font-semibold text-bad">{error("ownerUserId")}</p>
      ) : null}
    </div>
  );

  return (
    <form action={action} onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-5">
      <input type="hidden" name="slug" value={props.slug} />
      {props.id ? <input type="hidden" name="id" value={props.id} /> : null}
      {state.errors.form ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${state.errors.form}`)}
        </p>
      ) : null}

      <Card className="flex flex-col gap-5">
        <h2 className="text-lg font-bold text-ink">{t("contact")}</h2>
        {text("name", t("name"), { required: true, maxLength: 200 })}
        <div className="grid gap-5 sm:grid-cols-2">
          {text("phone", t("phone"), { type: "tel", inputMode: "tel", hint: t("phoneHint"), maxLength: 32 })}
          {text("email", t("email"), { type: "email", inputMode: "email", maxLength: 254 })}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {select(
            "source",
            t("source"),
            props.sources.map((s) => ({ value: s, label: t(`sources.${s}`) })),
          )}
          {props.members
            ? select(
                "ownerUserId",
                t("owner"),
                props.members.map((m) => ({ value: m.userId, label: m.label })),
                props.autoAssign && !props.id ? t("assignAutomatically") : t("unassigned"),
              )
            : null}
        </div>
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="text-lg font-bold text-ink">{t("property")}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          {select(
            "propertyType",
            t("propertyType"),
            props.propertyTypes.map((p) => ({ value: p, label: t(`propertyTypes.${p}`) })),
            t("notSet"),
          )}
          {text("configuration", t("configuration"), { hint: t("configurationHint"), maxLength: 60 })}
          {text("locality", t("locality"), { maxLength: 120 })}
          {text("city", t("city"), { maxLength: 120 })}
          {text("budgetMin", t("budgetMin", { currency: props.currency }), {
            inputMode: "decimal",
            hint: t("budgetHint"),
            maxLength: 24,
          })}
          {text("budgetMax", t("budgetMax", { currency: props.currency }), {
            inputMode: "decimal",
            maxLength: 24,
          })}
        </div>
      </Card>

      <Card className="flex flex-col gap-5">
        {field("notes", t("notes"), ({ id, describedBy, invalid }) => (
          <textarea
            id={id}
            name="notes"
            rows={4}
            maxLength={5000}
            defaultValue={v("notes")}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className={`${inputClass} py-2`}
          />
        ))}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {t("save")}
        </button>
        <Link href={props.cancelHref} className={buttonClass("secondary")}>
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}
