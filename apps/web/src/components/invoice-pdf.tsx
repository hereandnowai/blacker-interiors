"use client";

import { PdfDownload } from "@/components/pdf-download";
import { invoicePdfState, requestInvoicePdf } from "@/lib/invoice-actions";

/** An issued invoice as a PDF, with its UPI QR code when the firm is paid that way. */
export function InvoicePdf({ slug, invoiceId }: { slug: string; invoiceId: string }) {
  return (
    <PdfDownload
      id="invoice-pdf"
      request={(locale) => requestInvoicePdf({ slug, id: invoiceId, locale })}
      look={(documentId) => invoicePdfState({ slug, id: invoiceId, documentId })}
      href={(documentId) => `/t/${slug}/invoices/${invoiceId}/pdf/${documentId}`}
      signInTo={`/t/${slug}/invoices/${invoiceId}`}
      note={null}
    />
  );
}
