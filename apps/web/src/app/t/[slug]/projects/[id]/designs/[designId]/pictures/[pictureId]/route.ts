import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PICTURES = ["image/jpeg", "image/png"];

/**
 * A picture of a design, for showing in the page. The browser asks this address (same origin); the API behind
 * it checks the session and that the reader sees the project, and hands the file out only if it is what was
 * added. Only a JPEG or a PNG is ever passed on. A picture never changes under its id, so the reader's own
 * browser may keep it for an hour.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string; designId: string; pictureId: string }> },
): Promise<Response> {
  const { slug, id, designId, pictureId } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(designId) || !UUID.test(pictureId))
    return new Response(null, { status: 400 });
  const file = await rawApiBytes(`/designs/${designId}/pictures/${pictureId}/file`, slug);
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200) return new Response(null, { status: file.status });
  if (!PICTURES.includes(file.contentType)) return new Response(null, { status: 415 });
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
