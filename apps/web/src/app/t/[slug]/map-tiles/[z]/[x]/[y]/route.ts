import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMBER = /^\d{1,7}$/;

/**
 * Map tiles for the maps in the app. The browser asks this address (same origin, so the content security policy stays
 * closed); the API behind it checks the session, caches the tile and counts it against the workspace's quota. A
 * refusal is passed on as its status code and the map shows a grey square there.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; z: string; x: string; y: string }> },
): Promise<Response> {
  const { slug, z, x, y } = await context.params;
  if (!SLUG.test(slug) || ![z, x, y].every((n) => NUMBER.test(n))) return new Response(null, { status: 400 });
  const tile = await rawApiBytes(`/map/tiles/${z}/${x}/${y}`, slug);
  if (!tile) return new Response(null, { status: 401 });
  if (tile.status !== 200) return new Response(null, { status: tile.status });
  return new Response(new Uint8Array(tile.body), {
    status: 200,
    headers: { "Content-Type": tile.contentType, "Cache-Control": "private, max-age=86400" },
  });
}
