import { answer, callVisit, fromOwnPage, passOn, SLUG } from "@/lib/plan-start";

export const dynamic = "force-dynamic";

/** Asks for the visitor's covered plan to be read, with the visit's secret from the cookie. */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(404, {});
  if (!fromOwnPage(request)) return answer(403, { error: { code: "not_this_site" } });
  return passOn(await callVisit(slug, request, "/read", { method: "POST" }));
}
