import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The project's documents and photos as one zip to save, for the handover. The API behind this address checks
 * the session and that the reader is on the project, and puts the archive together from what is kept.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string }> },
): Promise<Response> {
  const { slug, id } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(id)) return new Response(null, { status: 400 });
  const page = `/t/${slug}/projects/${id}/site/handover`;
  const file = await rawApiBytes(`/handovers/${id}/documents.zip`, slug);
  if (!file || file.status === 401)
    return new Response(null, {
      status: 303,
      headers: { Location: `/auth/login?returnTo=${encodeURIComponent(page)}` },
    });
  if (file.status !== 200) return new Response(null, { status: file.status });
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="handover-documents.zip"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
