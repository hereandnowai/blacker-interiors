import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { endSessionUrl } from "@/lib/oidc";
import { getSession, SESSION_COOKIE, sessionId, sessionStore } from "@/lib/session";

export const dynamic = "force-dynamic";

/** POST only, with an Origin check, so a third-party page cannot sign users out (CSRF). */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== env().platformHost)
    return new NextResponse("Forbidden", { status: 403 });
  const session = await getSession();
  await sessionStore().destroy(await sessionId());
  let target = new URL("/", env().PUBLIC_URL);
  if (session) {
    try {
      target = await endSessionUrl(session.idToken);
    } catch {
      // Keycloak unreachable: the local session is already gone, send the user home.
    }
  }
  const response = NextResponse.redirect(target, 303);
  response.cookies.delete({ name: SESSION_COOKIE, path: "/" });
  return response;
}
