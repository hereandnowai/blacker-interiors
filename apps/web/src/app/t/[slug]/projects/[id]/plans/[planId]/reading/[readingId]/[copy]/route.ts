import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * One of the two copies of a plan's reading, for the person who checks what is covered: `picture` is the
 * drawing as it was worked on, `covered` is exactly what would be sent to AI. The API behind this checks the
 * session and that the reader sees the project.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; readingId: string; copy: string }> },
): Promise<Response> {
  const { slug, readingId, copy } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(readingId) || (copy !== "picture" && copy !== "covered"))
    return new Response(null, { status: 400 });
  const file = await rawApiBytes(`/plan-readings/${readingId}/${copy}`, slug);
  if (!file) return new Response(null, { status: 401 });
  if (file.status !== 200) return new Response(null, { status: file.status });
  if (file.contentType !== "image/png") return new Response(null, { status: 415 });
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
