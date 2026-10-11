import { callVisit, SLUG } from "@/lib/plan-start";

export const dynamic = "force-dynamic";

/** The visitor's own copy of the indicative deck, once it is printed: a plain link, proven by the visit's cookie. */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });
  const result = await callVisit(slug, request, "/deck", { wantBytes: true });
  if (!result) return new Response(null, { status: 502 });
  if (result.status !== 200 || !result.bytes)
    return new Response(null, { status: result.status === 200 ? 502 : result.status });
  return new Response(new Uint8Array(result.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="indicative-proposal.pdf"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
