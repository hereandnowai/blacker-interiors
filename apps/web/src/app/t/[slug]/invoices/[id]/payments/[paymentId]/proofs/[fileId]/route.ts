import { rawApi, rawApiBytes } from "@/lib/api";
import type { InvoicePayments } from "@/lib/invoices";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[89ab0-9a-f]{12}$/i;
const TYPES = ["application/pdf", "image/jpeg", "image/png"];

/**
 * The proof of a payment as a file to save. The browser asks this address (same origin); the API behind it checks
 * the session and that the reader may see the invoice, and hands the file out only if it is what was attached. It
 * is always saved, never shown in the page: what someone uploaded is not run in this site's name.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string; paymentId: string; fileId: string }> },
): Promise<Response> {
  const { slug, id, paymentId, fileId } = await context.params;
  if (!SLUG.test(slug) || ![id, paymentId, fileId].every((value) => UUID.test(value)))
    return new Response(null, { status: 400 });
  const payments = await rawApi<InvoicePayments>(`/invoices/${id}/payments`, slug);
  if (!payments) return new Response(null, { status: 401 });
  if (payments.status !== 200) return new Response(null, { status: payments.status });
  const proof = (payments.body as InvoicePayments).items
    .find((payment) => payment.id === paymentId)
    ?.proofs.find((file) => file.id === fileId);
  if (!proof) return new Response(null, { status: 404 });
  const file = await rawApiBytes(`/payments/${paymentId}/proofs/${fileId}/file`, slug);
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200) return new Response(null, { status: file.status });
  const plain = proof.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": TYPES.includes(file.contentType) ? file.contentType : "application/octet-stream",
      "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(proof.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
