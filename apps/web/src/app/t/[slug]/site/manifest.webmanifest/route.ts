import { getTranslations } from "next-intl/server";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The web app manifest of a workspace's site page: what lets a phone put it on its home screen and open it like
 * an app, straight on that page. It names no pictures: the phone then draws the first letter of the name.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (!SLUG.test(slug)) return new Response(null, { status: 400 });
  const t = await getTranslations("sitePhone");
  return new Response(
    JSON.stringify({
      name: t("appName"),
      short_name: t("appShortName"),
      start_url: `/t/${slug}/site`,
      scope: `/t/${slug}/`,
      display: "standalone",
      background_color: "#f6f4ef",
      theme_color: "#1f5c4d",
    }),
    { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-cache" } },
  );
}
