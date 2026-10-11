import { answer, callVisit, forgetVisit, fromOwnPage, keepVisit, passOn, SLUG } from "@/lib/plan-start";
import { clientAddress, clientCountry, publicSend } from "@/lib/public-api";

export const dynamic = "force-dynamic";

/** The visit this browser has, as it stands; 404 when it has none (or the workspace has no such page). */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(404, {});
  const result = await callVisit(slug, request, "");
  // A visit the API does not know any more is forgotten here too, so that the page starts afresh.
  if (result?.status === 404) await forgetVisit(slug);
  return passOn(result);
}

/**
 * Starts a visit: the proof that a person is there and the answer to the notice about AI go to the API; the
 * visit's secret comes back and is kept in a cookie that scripts cannot read. The page only learns the state.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return answer(404, {});
  if (!fromOwnPage(request)) return answer(403, { error: { code: "not_this_site" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return answer(400, { error: { code: "bad_request" } });
  }
  const started = await publicSend(slug, "/intakes", {
    method: "POST",
    json: body,
    clientIp: clientAddress(request.headers),
    headers: clientCountry(request.headers),
  });
  if (!started) return answer(502, { error: { code: "unavailable" } });
  const made = started.body as { id?: string | null; token?: string | null };
  if (started.status !== 201 || !made.id || !made.token)
    return answer(started.status === 201 ? 400 : started.status, started.body);
  await keepVisit(slug, { id: made.id, token: made.token });
  const state = await publicSend(slug, `/intakes/${made.id}`, { headers: { "X-Intake-Token": made.token } });
  return state ? answer(state.status, state.body) : answer(502, { error: { code: "unavailable" } });
}
