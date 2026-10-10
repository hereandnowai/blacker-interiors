"use client";

import { useTranslations } from "next-intl";
import { PdfDownload } from "@/components/pdf-download";
import { contractPdfState, requestContractPdf } from "@/lib/contract-actions";

/** A contract as a PDF. One that has not gone out is printed with "Draft" across it. */
export function ContractPdf({
  slug,
  contractId,
  draft,
}: {
  slug: string;
  contractId: string;
  /** True while the contract has not gone out. */
  draft: boolean;
}) {
  const t = useTranslations("contracts.pdf");
  return (
    <PdfDownload
      id="contract-pdf"
      request={(locale) => requestContractPdf({ slug, id: contractId, locale })}
      look={(documentId) => contractPdfState({ slug, id: contractId, documentId })}
      href={(documentId) => `/t/${slug}/contracts/${contractId}/pdf/${documentId}`}
      signInTo={`/t/${slug}/contracts/${contractId}`}
      note={draft ? t("draftNote") : null}
    />
  );
}
