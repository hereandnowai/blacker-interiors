import { rawApiBytes } from "@/lib/api";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

/** The workspace's logo, for showing it where the letterhead is set up. Only a picture is ever passed on. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 400 });
  const logo = await rawApiBytes("/letterhead/logo", slug);
  if (!logo) return new Response(null, { status: 401 });
  if (logo.status !== 200) return new Response(null, { status: logo.status });
  if (!TYPES.includes(logo.contentType)) return new Response(null, { status: 502 });
  return new Response(new Uint8Array(logo.body), {
    status: 200,
    headers: {
      "Content-Type": logo.contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
