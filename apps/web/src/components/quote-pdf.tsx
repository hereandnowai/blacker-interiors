"use client";

import { buttonClass, Card, Field, inputClass } from "@designos/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { quotePdfState, requestQuotePdf } from "@/lib/quote-actions";

/** The languages a PDF can be in: the ones the product is complete in. */
const LANGUAGES = ["en", "ta", "ar"] as const;
type Language = (typeof LANGUAGES)[number];
const POLL_MS = 1_500;
const GIVE_UP_MS = 90_000;

/**
 * Asks for the PDF of the version shown, waits while the worker prints it, and then downloads it. The same quote,
 * letterhead and language asked for again is the same file, so a second click is quick. A version that has not been
 * issued is printed with "Draft" across it.
 */
export function QuotePdf({
  slug,
  quoteId,
  versionNo,
  draft,
}: {
  slug: string;
  quoteId: string;
  versionNo: number;
  /** True while the version has not gone out. */
  draft: boolean;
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
      window.location.assign(`/auth/login?returnTo=${encodeURIComponent(`/t/${slug}/quotes/${quoteId}`)}`);
    };
    let latest = await requestQuotePdf({ slug, id: quoteId, version: versionNo, locale: language });
    const began = Date.now();
    while (alive.current && latest.ok && latest.status === "pending" && latest.id) {
      if (Date.now() - began > GIVE_UP_MS) {
        setState({ kind: "problem", key: "slow" });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      latest = await quotePdfState({ slug, id: quoteId, documentId: latest.id });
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
    const href = `/t/${slug}/quotes/${quoteId}/pdf/${latest.id}`;
    setState({ kind: "ready", href });
    // The address answers with a file to save, so the page stays where it is.
    window.location.assign(href);
  };

  return (
    <Card aria-labelledby="quote-pdf">
      <h2 id="quote-pdf" className="mb-3 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("language")} htmlFor="quote-pdf-language">
          <select
            id="quote-pdf-language"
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
      {draft ? <p className="mt-2 text-sm text-muted">{t("draftNote")}</p> : null}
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
