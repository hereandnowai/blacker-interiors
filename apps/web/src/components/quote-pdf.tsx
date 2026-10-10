"use client";

import { useTranslations } from "next-intl";
import { PdfDownload } from "@/components/pdf-download";
import { quotePdfState, requestQuotePdf } from "@/lib/quote-actions";

/**
 * The PDF of the version of a quote that is shown. A version that has not been issued is printed with "Draft"
 * across it.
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
  return (
    <PdfDownload
      id="quote-pdf"
      request={(locale) => requestQuotePdf({ slug, id: quoteId, version: versionNo, locale })}
      look={(documentId) => quotePdfState({ slug, id: quoteId, documentId })}
      href={(documentId) => `/t/${slug}/quotes/${quoteId}/pdf/${documentId}`}
      signInTo={`/t/${slug}/quotes/${quoteId}`}
      note={draft ? t("draftNote") : null}
    />
  );
}
