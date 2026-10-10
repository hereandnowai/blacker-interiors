"use client";

import { buttonClass, Card, Field, inputClass } from "@designos/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/** Where a PDF stands, as the server actions answer. */
export interface PdfState {
  ok: boolean;
  id?: string;
  status?: "pending" | "ready" | "failed";
  /** A key under `quotes.pdf`. */
  problem?: string;
  /** True when the person has to sign in again. */
  signIn?: boolean;
}

/** The languages a PDF can be in: the ones the product is complete in. */
const LANGUAGES = ["en", "ta", "ar"] as const;
type Language = (typeof LANGUAGES)[number];
const POLL_MS = 1_500;
const GIVE_UP_MS = 90_000;

/**
 * Asks for a document as a PDF, waits while the worker prints it, and then downloads it. The same document,
 * letterhead and language asked for again is the same file, so a second click is quick. What the document is (a
 * version of a quote, a contract) is the caller's: it says how to ask, how to look again, and where the file is.
 */
export function PdfDownload({
  id,
  request,
  look,
  href,
  signInTo,
  note,
}: {
  /** The id of the panel's heading; the language field's id is made from it. */
  id: string;
  request: (language: Language) => Promise<PdfState>;
  look: (documentId: string) => Promise<PdfState>;
  /** The address that answers with the file. */
  href: (documentId: string) => string;
  /** Where to come back to after signing in again. */
  signInTo: string;
  /** Said under the button, such as that a draft is printed as one; nothing when null. */
  note: string | null;
}) {
  const t = useTranslations("quotes.pdf");
  const tl = useTranslations("languages");
  const current = useLocale();
  const [language, setLanguage] = useState<Language>(LANGUAGES.find((l) => l === current) ?? "en");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "preparing" }
    | { kind: "ready"; href: string }
    | { kind: "problem"; key: string }
  >({ kind: "idle" });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = async (): Promise<void> => {
    setState({ kind: "preparing" });
    const signIn = (): void => {
      window.location.assign(`/auth/login?returnTo=${encodeURIComponent(signInTo)}`);
    };
    let latest = await request(language);
    const began = Date.now();
    while (alive.current && latest.ok && latest.status === "pending" && latest.id) {
      if (Date.now() - began > GIVE_UP_MS) {
        setState({ kind: "problem", key: "slow" });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      latest = await look(latest.id);
    }
    if (!alive.current) return;
    if (latest.signIn) {
      signIn();
      return;
    }
    if (!latest.ok || latest.status !== "ready" || !latest.id) {
      setState({ kind: "problem", key: latest.problem ?? "failed" });
      return;
    }
    const file = href(latest.id);
    setState({ kind: "ready", href: file });
    // The address answers with a file to save, so the page stays where it is.
    window.location.assign(file);
  };

  return (
    <Card aria-labelledby={id}>
      <h2 id={id} className="mb-3 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("language")} htmlFor={`${id}-language`}>
          <select
            id={`${id}-language`}
            value={language}
            onChange={(e) => {
              const chosen = LANGUAGES.find((l) => l === e.target.value);
              if (chosen) setLanguage(chosen);
              setState({ kind: "idle" });
            }}
            className={inputClass}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l} lang={l}>
                {tl(l)}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className={buttonClass("primary")}
          disabled={state.kind === "preparing"}
          onClick={() => {
            void start();
          }}
        >
          {t("download")}
        </button>
      </div>
      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
      <p role="status" className="mt-2 text-sm font-semibold text-ink">
        {state.kind === "preparing" ? t("preparing") : null}
        {state.kind === "ready" ? (
          <>
            {t("ready")}{" "}
            <a href={state.href} className="underline underline-offset-4">
              {t("again")}
            </a>
          </>
        ) : null}
      </p>
      {state.kind === "problem" ? (
        <p role="alert" className="mt-2 rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t.has(state.key) ? t(state.key) : t("failed")}
        </p>
      ) : null}
    </Card>
  );
}
