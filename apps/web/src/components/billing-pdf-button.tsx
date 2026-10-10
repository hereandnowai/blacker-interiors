"use client";

import { buttonClass } from "@designos/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { billingPdfState, requestBillingPdf } from "@/lib/invoice-actions";

const POLL_MS = 1_500;
const GIVE_UP_MS = 90_000;

/** The part of the download address that names each kind. */
const SEGMENT = {
  receipt: "receipt",
  credit_note: "credit-note",
  change_order: "change-order",
  purchase_order: "purchase-order",
  handover_pack: "handover-pack",
  design_deck: "design-deck",
} as const;

/**
 * Downloads a receipt, a credit note, a change order or a purchase order as a PDF, in the language the page is read in: asks for
 * it, waits while the worker prints it, and then saves it. One button per document, so that a list stays a list.
 */
export function BillingPdfButton({
  slug,
  kind,
  id,
  invoiceId,
  returnTo,
  label,
  name,
  withoutWords = false,
}: {
  slug: string;
  kind: keyof typeof SEGMENT;
  /** The payment's id, the credit note's or the change order's. */
  id: string;
  /** The invoice whose page this is on: where to come back to after signing in again. */
  invoiceId?: string;
  /** The page to come back to instead, for a document that is not on an invoice's page. */
  returnTo?: string;
  /** What the button says, and what it is called for someone who cannot see where it stands. */
  label: string;
  name: string;
  /** A design deck only: its sheets without the pages in words that follow the pictures. */
  withoutWords?: boolean;
}) {
  const t = useTranslations("quotes.pdf");
  const current = useLocale();
  const locale = ["en", "ta", "ar"].includes(current) ? current : "en";
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "preparing" } | { kind: "ready" } | { kind: "problem"; key: string }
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
    let latest = await requestBillingPdf({
      slug,
      kind,
      id,
      locale,
      ...(withoutWords ? { appendix: false } : {}),
    });
    const began = Date.now();
    while (alive.current && latest.ok && latest.status === "pending" && latest.id) {
      if (Date.now() - began > GIVE_UP_MS) {
        setState({ kind: "problem", key: "slow" });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      latest = await billingPdfState({ slug, kind, id, documentId: latest.id });
    }
    if (!alive.current) return;
    if (latest.signIn) {
      window.location.assign(
        `/auth/login?returnTo=${encodeURIComponent(returnTo ?? `/t/${slug}/invoices/${invoiceId ?? ""}`)}`,
      );
      return;
    }
    if (!latest.ok || latest.status !== "ready" || !latest.id) {
      setState({ kind: "problem", key: latest.problem ?? "failed" });
      return;
    }
    setState({ kind: "ready" });
    // The address answers with a file to save, so the page stays where it is.
    window.location.assign(`/t/${slug}/billing-pdf/${SEGMENT[kind]}/${id}/${latest.id}`);
  };
  const problem = state.kind === "problem" ? state.key : null;

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={buttonClass("ghost", "min-h-9 px-2 text-sm")}
        aria-label={name}
        disabled={state.kind === "preparing"}
        onClick={() => {
          void start();
        }}
      >
        {label}
      </button>
      <span role="status" className="text-sm text-muted">
        {state.kind === "preparing" ? t("preparing") : null}
      </span>
      {problem ? (
        <span role="alert" className="text-sm font-semibold text-bad">
          {t.has(problem) ? t(problem) : t("failed")}
        </span>
      ) : null}
    </span>
  );
}
