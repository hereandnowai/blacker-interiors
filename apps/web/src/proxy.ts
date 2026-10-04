import { NextResponse, type NextRequest } from "next/server";
import { securityHeaders } from "@/lib/security-headers";

/**
 * Runs on every page request:
 * - exposes the request path to server components (next-intl's request config uses it to pick the workspace's default language);
 * - sets security headers from runtime configuration (see lib/security-headers.ts).
 * Authentication is enforced per page and by the API, not here.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-designos-path", request.nextUrl.pathname);
  headers.set("x-designos-url", request.nextUrl.pathname + request.nextUrl.search);
  const response = NextResponse.next({ request: { headers } });
  for (const [name, value] of securityHeaders(process.env)) response.headers.set(name, value);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
