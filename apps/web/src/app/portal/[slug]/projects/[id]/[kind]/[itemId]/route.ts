import { portalCall, SLUG } from "@/lib/portal";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS: Readonly<Record<string, string>> = { quote: "quotes", invoice: "invoices" };
const LOCALES = ["en", "ta", "hi", "ar"];

/**
 * A quote's or an invoice's PDF for the client who is signed in to the portal. The API behind this knows the
 * client by their session and hands out only what belongs to one of their own projects, and only a PDF that
 * was printed already.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; id: string; kind: string; itemId: string }> },
): Promise<Response> {
  const { slug, id, kind, itemId } = await context.params;
  const path = KINDS[kind];
  if (!SLUG.test(slug) || !path || !UUID.test(id) || !UUID.test(itemId))
    return new Response(null, { status: 400 });
  const asked = new URL(request.url).searchParams.get("locale") ?? "";
  const locale = LOCALES.includes(asked) ? `?locale=${asked}` : "";
  const file = await portalCall(slug, `/projects/${id}/${path}/${itemId}/pdf${locale}`, { wantBytes: true });
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200 || !file.bytes)
    return new Response(null, { status: file.status === 200 ? 502 : file.status });
  return new Response(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${kind}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
