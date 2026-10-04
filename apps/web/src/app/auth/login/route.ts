import { safeReturnTo, sealSession } from "@designos/auth";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestLocale } from "@/i18n/request";
import { startLogin } from "@/lib/oidc";
import { cookieOptions, OIDC_STATE_COOKIE, sessionKey } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Starts Authorization Code + PKCE. The verifier, state and nonce travel in a short-lived sealed cookie, never in the URL. */
export async function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"), "/");
  const { url, flow } = await startLogin({ returnTo, locale: await resolveRequestLocale() });
  const response = NextResponse.redirect(url);
  response.cookies.set(
    OIDC_STATE_COOKIE,
    await sealSession(flow, sessionKey(), 600),
    cookieOptions(600, "/auth"),
  );
  return response;
}
