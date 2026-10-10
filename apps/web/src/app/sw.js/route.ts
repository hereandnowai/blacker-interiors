import { SERVICE_WORKER_SOURCE } from "@/lib/service-worker";

export const dynamic = "force-static";

/**
 * The service worker script. It has to come from the site's root to be allowed to act for the whole site, and browsers
 * must always check for a newer copy, hence no caching.
 */
export function GET(): Response {
  // A development build changes its scripts under the same names, so there they are never served from what was kept.
  const development = process.env.NODE_ENV === "production" ? "" : "self.DESIGNOS_DEVELOPMENT = true;\n";
  return new Response(development + SERVICE_WORKER_SOURCE, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "Service-Worker-Allowed": "/",
    },
  });
}
