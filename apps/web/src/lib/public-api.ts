import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Calls to the API's public routes (the enquiry form): no session, no token. Kept free of cookies and of the validated
 * web environment so that the proxy can use it as well. The visitor's address is passed on for the API's rate limit;
 * the API itself is never reachable from outside, so the header cannot be forged past this app.
 */
export interface PublicResult<T> {
  status: number;
  body: T | { error?: { code?: string; details?: unknown } };
}

export interface EnquiryFormConfig {
  workspace: string;
  defaultLocale: string;
  embedOrigins: string[];
  marketingConsentVersion: string;
}

export const ENQUIRY_PATH = /^\/enquiry\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\/|$)/;

export function publicApi<T>(
  slug: string,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; clientIp?: string } = {},
): Promise<PublicResult<T> | null> {
  const api = process.env.API_INTERNAL_URL;
  const site = process.env.PUBLIC_URL;
  if (!api || !site) return Promise.resolve(null);
  const url = new URL(`/t/${encodeURIComponent(slug)}/public${path}`, api);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const data = init.body === undefined ? undefined : JSON.stringify(init.body);
  return new Promise((resolve) => {
    const req = send(
      url,
      {
        method: init.method ?? "GET",
        timeout: 10_000,
        headers: {
          // The API resolves the workspace from the platform host and the /t/<slug> path.
          Host: new URL(site).host,
          Accept: "application/json",
          ...(init.clientIp ? { "X-Client-IP": init.clientIp } : {}),
          ...(data
            ? { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(data)) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          let body: unknown = {};
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          } catch {
            // not JSON: leave empty
          }
          resolve({ status: res.statusCode ?? 0, body: body as PublicResult<T>["body"] });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("API request timed out"));
    });
    req.on("error", () => {
      resolve(null);
    });
    if (data) req.write(data);
    req.end();
  });
}

const cache = new Map<string, { at: number; config: EnquiryFormConfig | null }>();
/** "There is a form" is remembered for half a minute; "there is none" only briefly, so switching one on shows at once. */
const CACHE_MS = { found: 30_000, missing: 3_000 };

/**
 * The public form of a workspace, or null when it has none (switched off, or no such workspace). Remembered for a
 * short while per web process: the proxy asks on every request to the form, and the answer rarely changes.
 */
export async function enquiryFormConfig(slug: string, now = Date.now()): Promise<EnquiryFormConfig | null> {
  const hit = cache.get(slug);
  if (hit && now - hit.at < (hit.config ? CACHE_MS.found : CACHE_MS.missing)) return hit.config;
  const result = await publicApi<EnquiryFormConfig>(slug, "/enquiry-form");
  if (!result) return hit?.config ?? null; // the API did not answer: keep what was known
  const config = result.status === 200 ? (result.body as EnquiryFormConfig) : null;
  cache.set(slug, { at: now, config });
  if (cache.size > 500) cache.delete(cache.keys().next().value ?? "");
  return config;
}

/** The visitor's address as the edge reports it (Cloudflare first, then the usual forwarding header). */
export function clientAddress(headers: { get(name: string): string | null }): string {
  const direct = headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  const address = direct.trim().slice(0, 64);
  return address === "" ? "unknown" : address;
}

export interface PublicSendResult {
  status: number;
  /** The answer as JSON, or an empty object when it was something else. */
  body: unknown;
  /** The answer's bytes, when they were asked for (a file). */
  bytes: Buffer | null;
  contentType: string;
}

/**
 * A call to the API's public routes that needs more than `publicApi` offers: other methods, headers of its own
 * (a visit's secret, the country the edge reports), a file as the body, or a file as the answer. Still no session
 * and no token; the API is never reachable from outside, so what is set here cannot be forged past this app.
 */
export function publicSend(
  slug: string,
  path: string,
  init: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    json?: unknown;
    raw?: { bytes: Uint8Array; contentType: string };
    headers?: Record<string, string>;
    clientIp?: string;
    /** Give the answer's bytes back instead of reading it as JSON. */
    wantBytes?: boolean;
  } = {},
): Promise<PublicSendResult | null> {
  const api = process.env.API_INTERNAL_URL;
  const site = process.env.PUBLIC_URL;
  if (!api || !site) return Promise.resolve(null);
  const url = new URL(`/t/${encodeURIComponent(slug)}/public${path}`, api);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const data =
    init.raw !== undefined
      ? Buffer.from(init.raw.bytes)
      : init.json === undefined
        ? undefined
        : Buffer.from(JSON.stringify(init.json), "utf8");
  return new Promise((resolve) => {
    const req = send(
      url,
      {
        method: init.method ?? "GET",
        timeout: 30_000,
        headers: {
          Host: new URL(site).host,
          Accept: init.wantBytes ? "*/*" : "application/json",
          ...(init.clientIp ? { "X-Client-IP": init.clientIp } : {}),
          ...(init.headers ?? {}),
          ...(data
            ? {
                "Content-Type": init.raw?.contentType ?? "application/json",
                "Content-Length": String(data.length),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const all = Buffer.concat(chunks);
          const contentType = res.headers["content-type"] ?? "";
          let body: unknown = {};
          if (!init.wantBytes || !contentType.startsWith("application/pdf")) {
            try {
              body = JSON.parse(all.toString("utf8") || "{}");
            } catch {
              // not JSON: leave empty
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            body,
            bytes: init.wantBytes && (res.statusCode ?? 0) === 200 ? all : null,
            contentType,
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("API request timed out"));
    });
    req.on("error", () => {
      resolve(null);
    });
    if (data) req.write(data);
    req.end();
  });
}

/** The country the edge reports for the visitor (Cloudflare), if it is a country code. */
export function clientCountry(headers: { get(name: string): string | null }): Record<string, string> {
  const country = headers.get("cf-ipcountry") ?? "";
  return /^[A-Za-z]{2}$/.test(country) ? { "X-Actor-Country": country.toUpperCase() } : {};
}
