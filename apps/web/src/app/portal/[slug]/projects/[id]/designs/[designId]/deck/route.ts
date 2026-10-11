import { portalCall, SLUG } from "@/lib/portal";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCALES = ["en", "ta", "hi", "ar"];

/** The deck of a design that was shown to the signed-in client, as a PDF to save: one that was printed already. */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; id: string; designId: string }> },
): Promise<Response> {
  const { slug, id, designId } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(designId)) return new Response(null, { status: 400 });
  const asked = new URL(request.url).searchParams.get("locale") ?? "";
  const locale = LOCALES.includes(asked) ? `?locale=${asked}` : "";
  const file = await portalCall(slug, `/projects/${id}/designs/${designId}/deck${locale}`, {
    wantBytes: true,
  });
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200 || !file.bytes)
    return new Response(null, { status: file.status === 200 ? 502 : file.status });
  return new Response(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="design.pdf"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
