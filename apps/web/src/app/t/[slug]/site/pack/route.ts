import { rawApi } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * What the phone on site needs for the day, as JSON: the page asks this address (same origin) when it has a
 * signal, and keeps the answer. The API behind it checks the session and what the reader may see.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return Response.json({ code: "bad_request" }, { status: 400 });
  const project = new URL(request.url).searchParams.get("project") ?? "";
  const result = await rawApi<unknown>(`/site-pack${UUID.test(project) ? `?project=${project}` : ""}`, slug);
  if (!result) return Response.json({ code: "signed_out" }, { status: 401 });
  const body = result.status === 200 ? { ...(result.body as object), at: Date.now() } : { code: "refused" };
  return Response.json(body, {
    status: result.status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
