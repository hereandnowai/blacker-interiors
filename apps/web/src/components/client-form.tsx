"use client";

import { buttonClass, Card, focusRing, inputClass } from "@designos/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, type ReactNode } from "react";
import { saveClient } from "@/lib/client-actions";
import type { ClientField, ClientFormState } from "@/lib/client-form-state";
import { useFormSubmit } from "@/lib/use-form-submit";

export interface ClientFormProps {
  slug: string;
  /** Present when editing. */
  id?: string;
  initial: Record<string, string>;
  /** Offered only to people who may hand clients to others. */
  members?: { userId: string; label: string }[];
  cancelHref: string;
}

/** Add and edit form for a client: a person or a company, with how to reach them and who looks after them. */
export function ClientForm(props: ClientFormProps) {
  const t = useTranslations("clients");
  const [state, action, pending] = useActionState<ClientFormState, FormData>(saveClient, {
    errors: {},
    values: props.initial,
  });
  const submit = useFormSubmit(action);
  const v = (key: string): string => state.values[key] ?? "";
  const error = (field: ClientField): string | undefined => {
    const key = state.errors[field];
    return key ? t(`errors.${key}`) : undefined;
  };
  const field = (
    name: ClientField,
    label: string,
    control: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode,
    hint?: string,
  ) => {
    const id = `client-${name}`;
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
  const input = (
    name: ClientField,
    label: string,
    extra: {
      type?: string;
      inputMode?: "tel" | "email";
      hint?: string;
      required?: boolean;
      maxLength: number;
    },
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
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-semibold text-ink">{t("kind")}</legend>
          <div className="flex flex-wrap gap-x-5">
            {(["individual", "company"] as const).map((kind) => (
              <label key={kind} className="flex min-h-11 items-center gap-2 text-ink">
                <input
                  type="radio"
                  name="kind"
                  value={kind}
                  defaultChecked={(v("kind") || "individual") === kind}
                  className={`size-4 accent-accent ${focusRing}`}
                />
                {t(`kinds.${kind}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {input("name", t("name"), { required: true, maxLength: 200 })}
        <div className="grid gap-5 sm:grid-cols-2">
          {input("phone", t("phone"), { type: "tel", inputMode: "tel", hint: t("phoneHint"), maxLength: 32 })}
          {input("email", t("email"), { type: "email", inputMode: "email", maxLength: 254 })}
        </div>
        {props.members
          ? field("ownerUserId", t("owner"), ({ id, describedBy, invalid }) => (
              <select
                id={id}
                name="ownerUserId"
                defaultValue={v("ownerUserId")}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className={inputClass}
              >
                <option value="">{t("unassigned")}</option>
                {props.members?.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.label}
                  </option>
                ))}
              </select>
            ))
          : null}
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
