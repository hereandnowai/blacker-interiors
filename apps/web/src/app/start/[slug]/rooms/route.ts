import { answer, callVisit, fromOwnPage, passOn, SLUG } from "@/lib/plan-start";

export const dynamic = "force-dynamic";

/** The rooms as the visitor settled them, passed on to the API. */
export async function PUT(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(404, {});
  if (!fromOwnPage(request)) return answer(403, { error: { code: "not_this_site" } });
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return answer(400, { error: { code: "bad_request" } });
  }
  return passOn(await callVisit(slug, request, "/rooms", { method: "PUT", json }));
}
