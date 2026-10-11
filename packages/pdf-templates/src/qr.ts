import { renderSVG } from "uqr";

/**
 * A QR code as a picture that a page can carry in itself ("data:" address): nothing is fetched to draw it. The
 * same settings wherever a code is drawn (an invoice's PDF, the client's "how to pay" page), so that a code reads
 * the same everywhere.
 */
export function qrCodeDataUri(text: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(renderSVG(text, { ecc: "M", border: 2 })).toString("base64")}`;
}
