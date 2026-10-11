import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILES: Readonly<Record<string, { type: string; disposition: string }>> = {
  proposal: { type: "application/pdf", disposition: 'attachment; filename="indicative-proposal.pdf"' },
  picture: { type: "image/png", disposition: "inline" },
};

/**
 * What a visitor of the plan page left with a lead: their proposal as a file to save, or the plan they sent.
 * The API behind this checks the session and that the reader may see the lead.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string; file: string }> },
): Promise<Response> {
  const { slug, id, file } = await context.params;
  const kind = FILES[file];
  if (!SLUG.test(slug) || !UUID.test(id) || !kind) return new Response(null, { status: 400 });
  const got = await rawApiBytes(`/leads/${id}/plan-visit/${file}`, slug);
  if (!got) return new Response(null, { status: 401 });
  if (got.status !== 200) return new Response(null, { status: got.status });
  if (got.contentType !== kind.type) return new Response(null, { status: 415 });
  return new Response(new Uint8Array(got.body), {
    status: 200,
    headers: {
      "Content-Type": kind.type,
      "Content-Disposition": kind.disposition,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
