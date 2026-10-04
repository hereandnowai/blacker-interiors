import { safeReturnTo, unsealSession } from "@designos/auth";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { finishLogin } from "@/lib/oidc";
import {
  cookieOptions,
  OIDC_STATE_COOKIE,
  SESSION_COOKIE,
  sessionKey,
  sessionStore,
  toPayload,
  type WebSession,
} from "@/lib/session";

export const dynamic = "force-dynamic";

function bounce(reason: string): NextResponse {
  const url = new URL("/", env().PUBLIC_URL);
  url.searchParams.set("login_error", reason);
  const response = NextResponse.redirect(url);
  response.cookies.delete({ name: OIDC_STATE_COOKIE, path: "/auth" });
  return response;
}

export async function GET(request: NextRequest) {
  const sealed = request.cookies.get(OIDC_STATE_COOKIE)?.value;
  const flow = sealed ? await unsealSession(sealed, sessionKey()) : null;
  if (
    !flow ||
    typeof flow.verifier !== "string" ||
    typeof flow.state !== "string" ||
    typeof flow.nonce !== "string"
  ) {
    return bounce("expired");
  }
  // Rebuild the callback URL from our configured public origin: behind a proxy the request URL may carry an internal host.
  const current = new URL(request.nextUrl.pathname + request.nextUrl.search, env().PUBLIC_URL);
  let result;
  try {
    result = await finishLogin(current, {
      verifier: flow.verifier,
      state: flow.state,
      nonce: flow.nonce,
    });
  } catch {
    return bounce("failed");
  }
  const { tokens, claims } = result;
  if (!claims?.sub) return bounce("failed");
  const session: WebSession = {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    idToken: tokens.id_token ?? "",
    expiresAt: Math.floor(Date.now() / 1000) + (tokens.expires_in ?? 300),
    sub: claims.sub,
    email: typeof claims.email === "string" ? claims.email : "",
    name:
      typeof claims.name === "string"
        ? claims.name
        : typeof claims.preferred_username === "string"
          ? claims.preferred_username
          : "",
  };
  const id = await sessionStore().create(toPayload(session));
  const target = safeReturnTo(typeof flow.returnTo === "string" ? flow.returnTo : "/", "/");
  const response = NextResponse.redirect(new URL(target, env().PUBLIC_URL));
  response.cookies.set(SESSION_COOKIE, id, cookieOptions(env().SESSION_MAX_SECONDS));
  response.cookies.delete({ name: OIDC_STATE_COOKIE, path: "/auth" });
  return response;
}
