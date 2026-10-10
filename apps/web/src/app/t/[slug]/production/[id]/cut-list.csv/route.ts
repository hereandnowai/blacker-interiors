import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The cut list of a production order as a CSV file to save, for the factory. The API behind it checks the
 * session and that the reader may see the order.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; id: string }> },
): Promise<Response> {
  const { slug, id } = await context.params;
  if (!SLUG.test(slug) || !UUID.test(id)) return new Response(null, { status: 400 });
  const page = `/t/${slug}/production/${id}`;
  const res = await rawApiBytes(`/production-orders/${id}/cut-list.csv`, slug);
  if (!res || res.status === 401)
    return new Response(null, {
      status: 303,
      headers: { Location: `/auth/login?returnTo=${encodeURIComponent(page)}` },
    });
  if (res.status !== 200) return new Response(null, { status: res.status });
  return new Response(new Uint8Array(res.body), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cut-list-${id.slice(0, 8)}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
