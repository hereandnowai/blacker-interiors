import { portalCall, SLUG } from "@/lib/portal";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A picture of a design that was shown to the client who is signed in to the portal. The API hands out only the
 * pictures the designer put into the deck, of a design of one of this client's own projects.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string; designId: string; pictureId: string }> },
): Promise<Response> {
  const { slug, id, designId, pictureId } = await context.params;
  if (!SLUG.test(slug) || ![id, designId, pictureId].every((value) => UUID.test(value)))
    return new Response(null, { status: 400 });
  const file = await portalCall(slug, `/projects/${id}/designs/${designId}/pictures/${pictureId}`, {
    wantBytes: true,
  });
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200 || !file.bytes)
    return new Response(null, { status: file.status === 200 ? 502 : file.status });
  if (file.contentType !== "image/jpeg" && file.contentType !== "image/png")
    return new Response(null, { status: 415 });
  return new Response(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
