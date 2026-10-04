import { NextResponse, type NextRequest } from "next/server";

/**
 * Exposes the request path to server components (next-intl's request config needs it to pick the tenant's default language
 * when the user has not chosen one). Nothing else happens here; authentication is enforced per page and by the API.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-designos-path", request.nextUrl.pathname);
  headers.set("x-designos-url", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
