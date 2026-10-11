import "server-only";
import { INTAKE_VISIT_DAYS } from "@designos/config";
import { cookies } from "next/headers";
import { clientAddress, clientCountry, publicSend, type PublicSendResult } from "@/lib/public-api";

/**
 * The server's half of "upload a plan, get an indicative deck" (Phase 3 S14). A visit's id and its secret are
 * kept in a cookie that scripts cannot read and that is only sent to this workspace's page: the browser never
 * handles the secret, and the deck can be a plain link. Every route of the page goes through here.
 */
export const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const cookieName = (slug: string): string => `designos_visit_${slug.replaceAll("-", "_")}`;

export interface Visit {
  id: string;
  token: string;
}

export async function readVisit(slug: string): Promise<Visit | null> {
  const value = (await cookies()).get(cookieName(slug))?.value ?? "";
  const dot = value.indexOf(".");
  const id = value.slice(0, dot);
  const token = value.slice(dot + 1);
  return dot > 0 && UUID.test(id) && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? { id, token } : null;
}

export async function keepVisit(slug: string, visit: Visit): Promise<void> {
  (await cookies()).set(cookieName(slug), `${visit.id}.${visit.token}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"),
    path: `/start/${slug}`,
    maxAge: INTAKE_VISIT_DAYS * 86_400,
  });
}

export async function forgetVisit(slug: string): Promise<void> {
  (await cookies()).set(cookieName(slug), "", { path: `/start/${slug}`, maxAge: 0 });
}

/**
 * Whether a request that changes something comes from this site's own page: the same origin, and a header that a
 * page of another site cannot add. A cookie alone would not be enough.
 */
export function fromOwnPage(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const from = ((): string | null => {
    try {
      return origin ? new URL(origin).host : null;
    } catch {
      return null;
    }
  })();
  return from !== null && from === host && request.headers.get("x-designos-visit") === "1";
}

export const answer = (status: number, body: unknown): Response =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** A call to the API about the visit this browser has, with the visitor's address and country passed on. */
export async function callVisit(
  slug: string,
  request: Request,
  path: string,
  init: Parameters<typeof publicSend>[2] = {},
): Promise<
  | PublicSendResult
  | { status: 404; body: { error: { code: string } }; bytes: null; contentType: string }
  | null
> {
  const visit = await readVisit(slug);
  if (!visit) return { status: 404, body: { error: { code: "no_visit" } }, bytes: null, contentType: "" };
  return publicSend(slug, `/intakes/${visit.id}${path}`, {
    ...init,
    clientIp: clientAddress(request.headers),
    headers: { ...(init.headers ?? {}), "X-Intake-Token": visit.token, ...clientCountry(request.headers) },
  });
}

/** Passes the API's answer on as it is: its status, and its body as JSON. */
export function passOn(result: Awaited<ReturnType<typeof callVisit>>): Response {
  if (!result) return answer(502, { error: { code: "unavailable" } });
  return answer(result.status, result.body);
}
