import "server-only";
import { createSessionStore, parseSessionKey, type SessionPayload } from "@designos/auth";
import { cookies } from "next/headers";
import { cache } from "react";
import { env } from "./env";
import { kv } from "./valkey";

export const SESSION_COOKIE = "designos_session";
export const OIDC_STATE_COOKIE = "designos_oidc";

export interface WebSession {
  accessToken: string;
  refreshToken: string | null;
  idToken: string;
  /** Epoch seconds when the access token expires. */
  expiresAt: number;
  sub: string;
  email: string;
  name: string;
}

export const sessionKey = (): Uint8Array => parseSessionKey(env().SESSION_SECRET);

export function sessionStore() {
  const e = env();
  return createSessionStore({
    kv,
    key: sessionKey(),
    ttlSeconds: e.SESSION_IDLE_SECONDS,
    maxLifetimeSeconds: e.SESSION_MAX_SECONDS,
  });
}

export const cookieOptions = (maxAgeSeconds?: number, path = "/") => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env().secureCookies,
  path,
  ...(maxAgeSeconds ? { maxAge: maxAgeSeconds } : {}),
});

const asSession = (p: SessionPayload | null): WebSession | null => {
  if (!p || typeof p.accessToken !== "string" || typeof p.sub !== "string") return null;
  return {
    accessToken: p.accessToken,
    refreshToken: typeof p.refreshToken === "string" ? p.refreshToken : null,
    idToken: typeof p.idToken === "string" ? p.idToken : "",
    expiresAt: typeof p.expiresAt === "number" ? p.expiresAt : 0,
    sub: p.sub,
    email: typeof p.email === "string" ? p.email : "",
    name: typeof p.name === "string" ? p.name : "",
  };
};

export const toPayload = (s: WebSession): SessionPayload => ({ ...s });

/** Current session id from the cookie (opaque, random). */
export async function sessionId(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** Reads the session once per request. Token refresh happens in lib/api.ts when a token is about to expire. */
export const getSession = cache(async (): Promise<WebSession | null> => {
  return asSession(await sessionStore().read(await sessionId()));
});
