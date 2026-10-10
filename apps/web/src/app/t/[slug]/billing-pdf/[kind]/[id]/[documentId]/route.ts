import { rawApi, rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[89ab0-9a-f]{12}$/i;
/** Where the API keeps each kind: a receipt belongs to a payment. */
const PATHS: Readonly<Record<string, string>> = {
  receipt: "payments",
  "credit-note": "credit-notes",
  "change-order": "change-orders",
  "purchase-order": "purchase-orders",
  "handover-pack": "handovers",
  "design-deck": "designs",
};

/**
 * A receipt's, a credit note's or a change order's PDF as a file to save. The browser asks this address (same origin); the API
 * behind it checks the session and that the reader may see the project, and hands out the stored file only if it
 * is what was stored.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; kind: string; id: string; documentId: string }> },
): Promise<Response> {
  const { slug, kind, id, documentId } = await context.params;
  const path = PATHS[kind];
  if (!SLUG.test(slug) || !path || !UUID.test(id) || !UUID.test(documentId))
    return new Response(null, { status: 400 });
  const state = await rawApi<{ fileName: string }>(`/${path}/${id}/pdf/${documentId}`, slug);
  if (!state) return new Response(null, { status: 401 });
  if (state.status !== 200) return new Response(null, { status: state.status });
  const file = await rawApiBytes(`/${path}/${id}/pdf/${documentId}/file`, slug);
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200) return new Response(null, { status: file.status });
  const name = (state.body as { fileName: string }).fileName.replace(/[^A-Za-z0-9._-]/g, "-");
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
