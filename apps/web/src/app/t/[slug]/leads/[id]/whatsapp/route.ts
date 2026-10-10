import { whatsappLink } from "@designos/config";
import { directionOf, type Locale } from "@designos/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import { NextResponse, type NextRequest } from "next/server";
import { rawApi } from "@/lib/api";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[89ab0-9a-f]{12}$/i;
const MAX_MESSAGE = 1000;

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/**
 * "Open WhatsApp" on a lead (PRD M15: click-to-chat, sent by staff, activity logged). The lead page posts the message
 * here in a new tab. The chat is noted on the lead's timeline first; only then does this tab move on to WhatsApp, so
 * nothing is sent without being logged. The address is built from the lead's own number, never from the form.
 *
 * The answer is a small page that moves on by itself rather than a redirect: browsers apply the page's `form-action`
 * policy to redirects that follow a form post, and that policy does not (and should not) name other websites.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> },
): Promise<NextResponse> {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== env().platformHost)
    return new NextResponse("Forbidden", { status: 403 });
  const { slug, id } = await params;
  if (!SLUG.test(slug) || !UUID.test(id)) return new NextResponse("Not found", { status: 404 });

  const page = `/t/${slug}/leads/${id}`;
  const back = (why: "empty" | "error"): NextResponse =>
    NextResponse.redirect(new URL(`${page}?whatsapp=${why}#lead-whatsapp`, env().PUBLIC_URL), 303);
  const form = await request.formData();
  const typed = form.get("message");
  const message = (typeof typed === "string" ? typed : "").trim().slice(0, MAX_MESSAGE);
  if (message === "") return back("empty");

  const lead = await rawApi<{ phone: string | null }>(`/leads/${id}`, slug);
  if (!lead || lead.status === 401) {
    return NextResponse.redirect(
      new URL(`/auth/login?returnTo=${encodeURIComponent(page)}`, env().PUBLIC_URL),
      303,
    );
  }
  if (lead.status !== 200) return back("error");
  const link = whatsappLink((lead.body as { phone: string | null }).phone ?? "", message);
  if (!link) return back("error");
  const logged = await rawApi<{ id: string }>(`/leads/${id}/activities`, slug, {
    method: "POST",
    body: { kind: "whatsapp", summary: message },
  });
  if (logged?.status !== 201) return back("error");

  const t = await getTranslations("whatsapp");
  const locale = (await getLocale()) as Locale;
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html lang="${locale}" dir="${directionOf(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url=${href}">
<meta name="robots" content="noindex">
<title>${escapeHtml(t("opening"))}</title>
</head>
<body style="font-family:system-ui,sans-serif;line-height:1.5;margin:2rem;color:#1f2933">
<h1 style="font-size:1.25rem">${escapeHtml(t("opening"))}</h1>
<p>${escapeHtml(t("closeTab"))}</p>
<p><a href="${href}" rel="noopener noreferrer">${escapeHtml(t("open"))}</a></p>
</body>
</html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
