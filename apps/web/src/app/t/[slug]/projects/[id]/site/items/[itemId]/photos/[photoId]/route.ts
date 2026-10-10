import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PICTURES = ["image/jpeg", "image/png"];

/**
 * A photo of a snag or an issue, for showing in the page. The API behind this address checks the session and
 * that the reader is on the project. Only a JPEG or a PNG is ever passed on, as a picture and nothing else.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string; itemId: string; photoId: string }> },
): Promise<Response> {
  const { slug, id, itemId, photoId } = await context.params;
  if (!SLUG.test(slug) || ![id, itemId, photoId].every((value) => UUID.test(value)))
    return new Response(null, { status: 400 });
  const file = await rawApiBytes(`/site-items/${itemId}/photos/${photoId}/file`, slug);
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200) return new Response(null, { status: file.status });
  if (!PICTURES.includes(file.contentType)) return new Response(null, { status: 415 });
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
