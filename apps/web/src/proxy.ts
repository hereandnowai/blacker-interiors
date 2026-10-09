import { NextResponse, type NextRequest } from "next/server";
import { ENQUIRY_PATH, enquiryFormConfig } from "@/lib/public-api";
import { securityHeaders } from "@/lib/security-headers";

/**
 * Runs on every page request:
 * - exposes the request path to server components (next-intl's request config uses it to pick the workspace's default language);
 * - sets security headers from runtime configuration (see lib/security-headers.ts). A workspace's public enquiry form
 *   may be framed by the websites that workspace has named; nothing else may be framed by anyone.
 * Authentication is enforced per page and by the API, not here.
 */
export async function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-designos-path", request.nextUrl.pathname);
  headers.set("x-designos-url", request.nextUrl.pathname + request.nextUrl.search);
  const response = NextResponse.next({ request: { headers } });
  const formOf = ENQUIRY_PATH.exec(request.nextUrl.pathname)?.[1];
  const embedders = formOf ? ((await enquiryFormConfig(formOf))?.embedOrigins ?? []) : [];
  for (const [name, value] of securityHeaders(process.env, embedders)) response.headers.set(name, value);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
