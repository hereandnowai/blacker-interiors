"use client";

import { buttonClass, Card, focusRing, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { submitEnquiry } from "@/lib/enquiry-actions";
import type { EnquiryField, EnquiryFormState } from "@/lib/enquiry-form-state";
import { solvePow, type PowChallenge } from "@/lib/pow-solver";

export interface EnquiryFormProps {
  slug: string;
  locale: string;
  /** Shown inside the firm's own website: the lead is then marked as coming from the widget. */
  embedded: boolean;
  propertyTypes: readonly string[];
  privacyHref: string;
  privacyLabel: string;
}

/**
 * The public enquiry form. While the visitor types, the page fetches a captcha challenge and does the proof of work
 * in the background; sending waits for it if it is not finished. A hidden trap field catches simple bots. After an
 * attempt the proof is spent, so a new one is prepared.
 */
export function EnquiryForm(props: EnquiryFormProps) {
  const t = useTranslations("enquiry");
  const tl = useTranslations("leads");
  const [state, action, pending] = useActionState<EnquiryFormState, FormData>(submitEnquiry, {
    errors: {},
    done: false,
    attempt: 0,
  });
  const proof = useRef<Promise<string> | null>(null);
  const [waiting, setWaiting] = useState(false);

  // One proof per attempt: fetched and solved as soon as the form shows, and again after each submission.
  useEffect(() => {
    const abort = new AbortController();
    proof.current = fetch(`/enquiry/${props.slug}/challenge`, { signal: abort.signal, cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error(`challenge ${String(response.status)}`);
        return response.json() as Promise<PowChallenge>;
      })
      .then((challenge) => solvePow(challenge, abort.signal));
    // A failure is dealt with when the form is sent; it must not show up as an unhandled rejection before that.
    proof.current.catch(() => undefined);
    return () => {
      abort.abort();
    };
  }, [props.slug, state.attempt]);

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setWaiting(true);
    void (proof.current ?? Promise.reject(new Error("no challenge")))
      .catch(() => "")
      .then((solution) => {
        data.set("captcha", solution);
        setWaiting(false);
        startTransition(() => {
          action(data);
        });
      });
  };

  if (state.done) {
    return (
      <Card role="status" className="flex flex-col gap-3">
        <h2 className="text-lg font-bold text-ink">{t("thanksTitle")}</h2>
        <p className="text-ink-soft">{t("thanks")}</p>
        <a
          href={`/enquiry/${props.slug}${props.embedded ? "?embed=1" : ""}`}
          className={`${buttonClass("secondary")} self-start`}
        >
          {t("another")}
        </a>
      </Card>
    );
  }

  const error = (field: EnquiryField): string | undefined => {
    const key = state.errors[field];
    return key ? t(`errors.${key}`) : undefined;
  };
  const field = (
    name: EnquiryField | "propertyType",
    label: string,
    control: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode,
    hint?: string,
  ) => {
    const id = `enquiry-${name}`;
    const message = name === "propertyType" ? undefined : error(name);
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
    name: EnquiryField,
    label: string,
    extra: {
      type?: string;
      inputMode?: "tel" | "email";
      autoComplete?: string;
      maxLength: number;
      required?: boolean;
      hint?: string;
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
          autoComplete={extra.autoComplete ?? "off"}
          maxLength={extra.maxLength}
          required={extra.required}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={inputClass}
        />
      ),
      extra.hint,
    );

  return (
    <form action={action} onSubmit={submit} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={props.slug} />
      <input type="hidden" name="locale" value={props.locale} />
      <input type="hidden" name="embedded" value={props.embedded ? "1" : ""} />
      <noscript>
        <p className="rounded-lg bg-warn-tint p-3 font-semibold text-warn">{t("needsScript")}</p>
      </noscript>
      {state.errors.form ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${state.errors.form}`)}
        </p>
      ) : null}
      <Card className="flex flex-col gap-5">
        {input("name", t("name"), { maxLength: 200, required: true, autoComplete: "name" })}
        <div className="grid gap-5 sm:grid-cols-2">
          {input("phone", t("phone"), { type: "tel", inputMode: "tel", maxLength: 32, autoComplete: "tel" })}
          {input("email", t("email"), {
            type: "email",
            inputMode: "email",
            maxLength: 254,
            autoComplete: "email",
          })}
        </div>
        <p className="text-sm text-muted">{t("contactHint")}</p>
        {field("propertyType", t("propertyType"), ({ id }) => (
          <select id={id} name="propertyType" defaultValue="" className={inputClass}>
            <option value="">{t("notSure")}</option>
            {props.propertyTypes.map((p) => (
              <option key={p} value={p}>
                {tl(`propertyTypes.${p}`)}
              </option>
            ))}
          </select>
        ))}
        <div className="grid gap-5 sm:grid-cols-2">
          {input("locality", t("locality"), { maxLength: 120 })}
          {input("city", t("city"), { maxLength: 120, autoComplete: "address-level2" })}
        </div>
        {field("message", t("message"), ({ id, describedBy, invalid }) => (
          <textarea
            id={id}
            name="message"
            rows={4}
            maxLength={2000}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className={`${inputClass} py-2`}
          />
        ))}
        {/* The trap: hidden from people (and from assistive technology), tempting to a script that fills in everything. */}
        <div aria-hidden="true" className="absolute start-[-9999px] top-auto size-px overflow-hidden">
          <label htmlFor="enquiry-website">{t("trap")}</label>
          <input id="enquiry-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>
        <label className="flex min-h-11 items-start gap-2 text-ink">
          <input
            type="checkbox"
            name="marketingConsent"
            className={`mt-1 size-4 shrink-0 accent-accent ${focusRing}`}
          />
          <span>{t("marketing")}</span>
        </label>
        <p className="text-sm text-muted">
          {t("privacy")}{" "}
          <a
            href={props.privacyHref}
            target={props.embedded ? "_blank" : undefined}
            rel={props.embedded ? "noopener" : undefined}
            className={`rounded text-ink-soft underline underline-offset-4 ${focusRing}`}
          >
            {props.privacyLabel}
          </a>
        </p>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || waiting} className={buttonClass("primary")}>
          {t("send")}
        </button>
        {waiting ? (
          <p role="status" className="text-sm text-muted">
            {t("checking")}
          </p>
        ) : null}
      </div>
    </form>
  );
}
