"use client";

import { buttonClass, Card, Field, inputClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { takeQuoteStep } from "@/lib/quote-actions";
import type { QuoteStep } from "@/lib/quotes";

/** Steps that take a note: the reason for a decision, or what the client said. */
const WITH_NOTE: readonly QuoteStep[] = ["approve", "return", "accept", "decline"];
const CAREFUL: readonly QuoteStep[] = ["discard", "decline"];

/**
 * What can be done next with a version of a quote: send it for approval, approve it, send it back, issue it, mark
 * it accepted or declined, start the next version, or discard a draft. The API says which of these the person may
 * take now; each one asks once before it happens. In the builder the steps wait until the changes are saved, so
 * that what is issued is what is on the screen.
 */
export function QuoteSteps({
  slug,
  quoteId,
  versionNo,
  actions,
  blocked = false,
}: {
  slug: string;
  quoteId: string;
  versionNo: number;
  actions: readonly QuoteStep[];
  /** True while the builder has changes that are not saved. */
  blocked?: boolean;
}) {
  const t = useTranslations("quotes.steps");
  const router = useRouter();
  const [asking, setAsking] = useState<QuoteStep | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (actions.length === 0) return null;
  const page = `/t/${slug}/quotes/${quoteId}`;

  const take = (step: QuoteStep): void => {
    start(async () => {
      const result = await takeQuoteStep({ slug, id: quoteId, version: versionNo, step, note });
      if (result.signIn) {
        window.location.assign(`/auth/login?returnTo=${encodeURIComponent(page)}`);
        return;
      }
      if (!result.ok) {
        setProblem(result.problem ?? "generic");
        return;
      }
      setAsking(null);
      setNote("");
      setProblem(null);
      // A new or a discarded version is not the one in the address any more: show the newest.
      if (step === "revise" || step === "discard") router.replace(page);
      router.refresh();
    });
  };

  return (
    <Card aria-labelledby="quote-steps">
      <h2 id="quote-steps" className="mb-3 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      {asking === null ? (
        <>
          <div className="flex flex-wrap gap-2">
            {actions.map((step) => (
              <button
                key={step}
                type="button"
                className={buttonClass(
                  "secondary",
                  CAREFUL.includes(step) ? "border-bad text-bad" : undefined,
                )}
                disabled={blocked || pending}
                {...(blocked ? { "aria-describedby": "quote-steps-blocked" } : {})}
                onClick={() => {
                  setProblem(null);
                  setAsking(step);
                }}
              >
                {t(step)}
              </button>
            ))}
          </div>
          {blocked ? (
            <p id="quote-steps-blocked" className="mt-2 text-sm text-muted">
              {t("saveFirst")}
            </p>
          ) : null}
        </>
      ) : (
        <div role="group" aria-labelledby="quote-step-question" className="flex max-w-xl flex-col gap-3">
          <p id="quote-step-question" className="font-semibold text-ink">
            {t(`confirm.${asking}`)}
          </p>
          {WITH_NOTE.includes(asking) ? (
            <Field label={t("note")} htmlFor="quote-step-note">
              <textarea
                id="quote-step-note"
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                }}
                rows={2}
                maxLength={1000}
                className={`${inputClass} py-2`}
              />
            </Field>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass("primary")}
              disabled={pending}
              onClick={() => {
                take(asking);
              }}
            >
              {pending ? t("working") : t("yes")}
            </button>
            <button
              type="button"
              className={buttonClass("ghost")}
              disabled={pending}
              onClick={() => {
                setAsking(null);
                setProblem(null);
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
      {problem ? (
        <p role="alert" className="mt-3 rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t.has(`errors.${problem}`) ? t(`errors.${problem}`) : t("errors.generic")}
        </p>
      ) : null}
    </Card>
  );
}
