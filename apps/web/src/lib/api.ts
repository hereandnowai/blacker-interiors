import "server-only";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { cache } from "react";
import { env } from "./env";
import { refresh } from "./oidc";
import { getSession, sessionId, sessionStore, toPayload, type WebSession } from "./session";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
  }
}

/** Returns a usable access token, refreshing it (once per request) when it is about to expire. Null means signed out. */
const accessToken = cache(async (): Promise<string | null> => {
  const session = await getSession();
  if (!session) return null;
  if (session.expiresAt - Math.floor(Date.now() / 1000) > 30) return session.accessToken;
  if (!session.refreshToken) return null;
  try {
    const tokens = await refresh(session.refreshToken);
    const next: WebSession = {
      ...session,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? session.refreshToken,
      idToken: tokens.id_token ?? session.idToken,
      expiresAt: Math.floor(Date.now() / 1000) + (tokens.expires_in ?? 300),
    };
    const id = await sessionId();
    if (id) await sessionStore().replace(id, toPayload(next));
    return next.accessToken;
  } catch {
    return null; // refresh token revoked or expired: treat as signed out
  }
});

export interface RawResult<T> {
  status: number;
  body: T | { error?: { code?: string; message?: string; requestId?: string } };
}

/**
 * Server-to-server GET with an explicit Host header. The API resolves the tenant from Host, and Node's fetch (undici)
 * silently ignores a Host override, so this uses node:http(s) directly.
 */
export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

function requestJson(
  method: "GET" | WriteMethod,
  url: URL,
  headers: Record<string, string>,
  payload?: unknown,
  /** A file sent as it is, in place of a JSON payload; the answer is JSON all the same. */
  file?: { bytes: Buffer; contentType: string },
): Promise<{ status: number; body: unknown }> {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const data = file ? file.bytes : payload === undefined ? undefined : JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method,
        headers: data
          ? {
              ...headers,
              "Content-Type": file ? file.contentType : "application/json",
              "Content-Length": String(Buffer.byteLength(data)),
            }
          : headers,
        // A file of some megabytes takes longer to hand over than a form.
        timeout: file ? 60_000 : 10_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = {};
          try {
            body = text ? JSON.parse(text) : {};
          } catch {
            // non-JSON error body: leave empty
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("API request timed out"));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

/**
 * The country the edge reports for the person (Cloudflare's `CF-IPCountry`), passed on to the API, which is not
 * reachable from outside and so cannot see it itself. The AI router uses it to keep Google AI Studio out for
 * people in the EEA, Switzerland and the UK (PRD 7.6). Absent in development.
 */
async function actorCountry(): Promise<Record<string, string>> {
  try {
    const country = (await headers()).get("cf-ipcountry");
    return country && /^[A-Za-z0-9]{2}$/.test(country) ? { "X-Actor-Country": country.toUpperCase() } : {};
  } catch {
    // Outside a request (a build step) there are no headers to read.
    return {};
  }
}

/** Never redirects or throws control flow. Used where a failure must not abort rendering (e.g. choosing a language). */
export async function rawApi<T>(
  path: string,
  tenant?: string,
  init?: { method: WriteMethod; body?: unknown },
): Promise<RawResult<T> | null> {
  const token = await accessToken();
  if (!token) return null;
  const e = env();
  const prefix = tenant ? `/t/${encodeURIComponent(tenant)}` : "";
  try {
    const res = await requestJson(
      init?.method ?? "GET",
      new URL(`${prefix}${path}`, e.API_INTERNAL_URL),
      {
        Authorization: `Bearer ${token}`,
        Host: e.platformHost,
        Accept: "application/json",
        ...(await actorCountry()),
      },
      init?.body,
    );
    return { status: res.status, body: res.body as RawResult<T>["body"] };
  } catch {
    return null;
  }
}

/**
 * Sends a file to the API as the body of the request, as the signed-in user. The name travels in a header
 * (percent-encoded, so that any language survives it). Like `rawApi`, it never redirects or throws.
 */
export async function rawApiUpload<T>(
  path: string,
  tenant: string,
  file: { bytes: Buffer; contentType: string; name: string },
  /** More about the file, each in a header of its own, percent-encoded like the name. */
  more: Readonly<Record<string, string>> = {},
): Promise<RawResult<T> | null> {
  const token = await accessToken();
  if (!token) return null;
  const e = env();
  try {
    const res = await requestJson(
      "POST",
      new URL(`/t/${encodeURIComponent(tenant)}${path}`, e.API_INTERNAL_URL),
      {
        Authorization: `Bearer ${token}`,
        Host: e.platformHost,
        Accept: "application/json",
        "X-File-Name": encodeURIComponent(file.name),
        ...Object.fromEntries(Object.entries(more).map(([key, value]) => [key, encodeURIComponent(value)])),
      },
      undefined,
      { bytes: file.bytes, contentType: file.contentType },
    );
    return { status: res.status, body: res.body as RawResult<T>["body"] };
  } catch {
    return null;
  }
}

/**
 * Fetches a binary resource (a map tile) from the API for the signed-in user. Returns the status with no body when the
 * API refuses or fails, so the caller can pass the status on; null when nobody is signed in.
 */
export async function rawApiBytes(
  path: string,
  tenant: string,
): Promise<{ status: number; contentType: string; body: Buffer } | null> {
  const token = await accessToken();
  if (!token) return null;
  const e = env();
  const url = new URL(`/t/${encodeURIComponent(tenant)}${path}`, e.API_INTERNAL_URL);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve) => {
    const req = send(
      url,
      { method: "GET", headers: { Authorization: `Bearer ${token}`, Host: e.platformHost }, timeout: 10_000 },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const status = res.statusCode ?? 502;
          const ok = status >= 200 && status < 300;
          resolve({
            status,
            contentType: ok ? (res.headers["content-type"] ?? "application/octet-stream") : "",
            body: ok ? Buffer.concat(chunks) : Buffer.alloc(0),
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("API request timed out"));
    });
    req.on("error", () => {
      resolve({ status: 502, contentType: "", body: Buffer.alloc(0) });
    });
    req.end();
  });
}

/** Page-level API access: 401 sends the user to sign in, 403 and 404 render the matching Next.js pages. */
export async function apiFetch<T>(
  path: string,
  options: { tenant?: string; returnTo: string; method?: WriteMethod; body?: unknown },
): Promise<T> {
  const result = await rawApi<T>(
    path,
    options.tenant,
    options.method ? { method: options.method, body: options.body } : undefined,
  );
  const login = `/auth/login?returnTo=${encodeURIComponent(options.returnTo)}`;
  if (!result || result.status === 401) redirect(login);
  if (result.status >= 200 && result.status < 300) return result.body as T;
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  const err = (result.body as { error?: { code?: string; message?: string; requestId?: string } }).error;
  throw new ApiError(result.status, err?.code ?? "error", err?.message ?? "API error", err?.requestId);
}

export interface MyTenant {
  slug: string;
  name: string;
  defaultLocale: string;
  role: string;
}

export const getMyTenants = cache(async (returnTo: string): Promise<MyTenant[]> => {
  return (await apiFetch<{ items: MyTenant[] }>("/me/tenants", { returnTo })).items;
});

export const getMyTenantsQuiet = cache(async (): Promise<MyTenant[]> => {
  const r = await rawApi<{ items: MyTenant[] }>("/me/tenants");
  return r?.status === 200 ? (r.body as { items: MyTenant[] }).items : [];
});

export interface Profile {
  userId: string;
  email: string;
  platformRole: "super_admin" | "support_agent" | null;
}

export const getProfileQuiet = cache(async (): Promise<Profile | null> => {
  const r = await rawApi<Profile>("/me/profile");
  return r?.status === 200 ? (r.body as Profile) : null;
});

export interface Me {
  userId: string;
  email: string;
  tenant: { id: string; slug: string; source: string };
  role: string;
  permissions: string[];
}

/** The caller's role and permissions in a workspace, fetched once per request however many components ask. */
export const getMe = cache(async (slug: string, returnTo: string): Promise<Me> => {
  return apiFetch<Me>("/me", { tenant: slug, returnTo });
});
