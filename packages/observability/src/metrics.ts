import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";

/** Minimal request/response shapes so the middleware has no Express dependency. */
export interface HttpRequestLike {
  method: string;
  path?: string;
  url: string;
  route?: { path?: unknown } | undefined;
}
export interface HttpResponseLike {
  statusCode: number;
  on(event: "finish", listener: () => void): unknown;
}

export interface MetricsOptions {
  /** Metric name prefix, e.g. "designos_api_". */
  prefix: string;
  /** Paths that are never measured (probes, the metrics endpoint itself). */
  ignorePaths?: readonly string[];
}

/**
 * Tenant-agnostic by design: no tenant, user or full URL labels. That keeps cardinality bounded and keeps personal and
 * commercial information out of the metrics store. Routes are labelled by their template, not the concrete path.
 */
export function createMetrics(options: MetricsOptions) {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: options.prefix });
  const ignore = new Set(options.ignorePaths ?? []);

  const requests = new Counter({
    name: `${options.prefix}http_requests_total`,
    help: "HTTP requests by method, route template and status class",
    labelNames: ["method", "route", "status_class"] as const,
    registers: [registry],
  });
  const duration = new Histogram({
    name: `${options.prefix}http_request_duration_seconds`,
    help: "HTTP request duration in seconds",
    labelNames: ["method", "route", "status_class"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  const routeOf = (req: HttpRequestLike): string => {
    const p = req.route?.path;
    return typeof p === "string" ? p : "unmatched";
  };
  const statusClass = (code: number): string => `${String(Math.floor(code / 100))}xx`;

  return {
    registry,
    requests,
    duration,
    /** Express-compatible middleware. Mount before routing so every request is counted, including 404s. */
    middleware() {
      return (req: HttpRequestLike, res: HttpResponseLike, next: () => void): void => {
        const path = req.path ?? req.url.split("?")[0] ?? "";
        if (ignore.has(path)) {
          next();
          return;
        }
        const end = duration.startTimer();
        res.on("finish", () => {
          const labels = {
            method: req.method,
            route: routeOf(req),
            status_class: statusClass(res.statusCode),
          };
          requests.inc(labels);
          end(labels);
        });
        next();
      };
    },
    render: (): Promise<string> => registry.metrics(),
    contentType: registry.contentType,
  };
}

export type Metrics = ReturnType<typeof createMetrics>;

/** True for loopback, link-local and RFC 1918 private addresses (including IPv4-mapped IPv6). */
export function isPrivateAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (a === "::1" || a === "localhost") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (!m) return /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
  const [o1, o2] = [Number(m[1]), Number(m[2])];
  return (
    o1 === 10 ||
    o1 === 127 ||
    (o1 === 172 && o2 >= 16 && o2 <= 31) ||
    (o1 === 192 && o2 === 168) ||
    (o1 === 169 && o2 === 254)
  );
}

/**
 * The metrics endpoint is never public. With METRICS_TOKEN set it needs `Authorization: Bearer <token>`;
 * without one it answers only to private network addresses (the Prometheus container on the same host).
 */
export function isMetricsRequestAllowed(input: {
  token: string | undefined;
  authorization: string | undefined;
  remoteAddress: string | undefined;
}): boolean {
  if (input.token) {
    const presented = /^Bearer\s+(\S+)$/i.exec(input.authorization ?? "")?.[1];
    // token is non-empty here, so an absent or empty presented value always differs in length
    if (presented?.length !== input.token.length) return false;
    let diff = 0;
    for (let i = 0; i < input.token.length; i += 1)
      diff |= presented.charCodeAt(i) ^ input.token.charCodeAt(i);
    return diff === 0;
  }
  return isPrivateAddress(input.remoteAddress);
}
