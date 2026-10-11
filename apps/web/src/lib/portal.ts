import "server-only";
import { PORTAL_SESSION_DAYS } from "@designos/config";
import { cookies } from "next/headers";
import { publicSend, type PublicSendResult } from "@/lib/public-api";

/**
 * The server's half of the client portal (PRD M6; Phase 3 S9; ADR-0002). A client's session secret lives in a
 * cookie that scripts cannot read and that is only sent to this workspace's portal: the browser never handles
 * it, and every call to the API about the client goes through here.
 */
export const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

const cookieName = (slug: string): string => `designos_portal_${slug.replaceAll("-", "_")}`;
const path = (slug: string): string => `/portal/${slug}`;

export async function readPortalSecret(slug: string): Promise<string | null> {
  const value = (await cookies()).get(cookieName(slug))?.value ?? "";
  return SECRET.test(value) ? value : null;
}

export async function keepPortalSecret(slug: string, secret: string): Promise<void> {
  (await cookies()).set(cookieName(slug), secret, {
    httpOnly: true,
    sameSite: "lax",
    secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"),
    path: path(slug),
    maxAge: PORTAL_SESSION_DAYS * 86_400,
  });
}

export async function forgetPortalSecret(slug: string): Promise<void> {
  (await cookies()).set(cookieName(slug), "", { path: path(slug), maxAge: 0 });
}

/** A call to the API as the client who is signed in here; null when nobody is, or the API cannot be reached. */
export async function portalCall(
  slug: string,
  route: string,
  init: Parameters<typeof publicSend>[2] = {},
): Promise<PublicSendResult | null> {
  const secret = await readPortalSecret(slug);
  if (!secret) return null;
  return publicSend(slug, `/portal${route}`, {
    ...init,
    headers: { ...(init.headers ?? {}), "X-Portal-Session": secret },
  });
}

/** Who is signed in and what they may see, as the API gives it (`GET /public/portal/me`). */
export interface PortalMe {
  workspace: { name: string };
  client: { name: string };
  projects: { id: string; name: string; status: string; since: string }[];
}
