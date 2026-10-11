import { loadMessages, type Locale } from "@designos/i18n";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChangeOrderDocument, type ChangeOrderDocumentInput } from "./change-order.js";
import { ContractDocument, type ContractDocumentInput } from "./contract.js";
import { DeckDocument, type DeckDocumentInput } from "./deck.js";
import { IndicativeDeckDocument, type IndicativeDeckInput } from "./indicative.js";
import { InvoiceDocument, type InvoiceDocumentInput } from "./invoice.js";
import { HandoverDocument, type HandoverDocumentInput } from "./handover.js";
import { PurchaseOrderDocument, type PurchaseOrderDocumentInput } from "./purchase-order.js";
import { QuoteDocument, type QuoteDocumentInput } from "./quote.js";
import { ReceiptDocument, type ReceiptDocumentInput } from "./receipt.js";

export { ChangeOrderDocument, type ChangeOrderDocumentInput } from "./change-order.js";
export { safeColour, textOn } from "./colour.js";
export { ContractDocument, type ContractDocumentInput } from "./contract.js";
export { DeckDocument, type DeckDocumentInput } from "./deck.js";
export { IndicativeDeckDocument, type IndicativeDeckInput } from "./indicative.js";
export { InvoiceDocument, type InvoiceDocumentInput } from "./invoice.js";
export { HandoverDocument, type HandoverDocumentInput } from "./handover.js";
export { PurchaseOrderDocument, type PurchaseOrderDocumentInput } from "./purchase-order.js";
export { qrCodeDataUri } from "./qr.js";
export { ReceiptDocument, type ReceiptDocumentInput } from "./receipt.js";
export {
  QuoteDocument,
  type Letterhead,
  type QuoteDocumentInput,
  type QuoteDocumentLine,
  type QuoteDocumentSection,
} from "./quote.js";

/**
 * The quote as one self-contained HTML page: fonts, styles and the logo are inside it, so printing it needs no
 * network. The same input always gives the same page.
 */
export function renderQuoteHtml(input: QuoteDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(QuoteDocument, { input }))}`;
}

/** The contract as one self-contained HTML page, like the quote. */
export function renderContractHtml(input: ContractDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(ContractDocument, { input }))}`;
}

/** The invoice as one self-contained HTML page; its UPI QR code is drawn inside the page. */
export function renderInvoiceHtml(input: InvoiceDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(InvoiceDocument, { input }))}`;
}

/** The receipt as one self-contained HTML page. */
export function renderReceiptHtml(input: ReceiptDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(ReceiptDocument, { input }))}`;
}

/** The change order as one self-contained HTML page. */
export function renderChangeOrderHtml(input: ChangeOrderDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(ChangeOrderDocument, { input }))}`;
}

/** The purchase order as one self-contained HTML page. */
export function renderPurchaseOrderHtml(input: PurchaseOrderDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(PurchaseOrderDocument, { input }))}`;
}

/** The handover pack as one self-contained HTML page. */
export function renderHandoverHtml(input: HandoverDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(HandoverDocument, { input }))}`;
}

/** The design deck as one self-contained HTML page. */
export function renderDeckHtml(input: DeckDocumentInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(DeckDocument, { input }))}`;
}

/** The indicative deck as one self-contained HTML page. */
export function renderIndicativeDeckHtml(input: IndicativeDeckInput): string {
  return `<!doctype html>${renderToStaticMarkup(createElement(IndicativeDeckDocument, { input }))}`;
}

/** "Page 2 of 3" for the foot of each printed page, with the two numbers left for the printer to fill in. */
export function pageFooterHtml(locale: Locale): string {
  const text = loadMessages(locale)
    .quotePdf.page.replace("{page}", '<span class="pageNumber"></span>')
    .replace("{pages}", '<span class="totalPages"></span>');
  return `<div style="width:100%;font-size:7pt;color:#666666;text-align:center;font-family:sans-serif">${text}</div>`;
}
