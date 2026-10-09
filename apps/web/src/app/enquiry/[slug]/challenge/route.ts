import { clientAddress, publicApi } from "@/lib/public-api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** A fresh captcha challenge for the public enquiry form of this workspace. Passed through from the API. */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });
  const result = await publicApi<unknown>(slug, "/enquiry-challenge", {
    clientIp: clientAddress(request.headers),
  });
  if (!result) return new Response(null, { status: 502 });
  if (result.status !== 200) return new Response(null, { status: result.status });
  return Response.json(result.body, { headers: { "Cache-Control": "no-store" } });
}
