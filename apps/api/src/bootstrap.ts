import { UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "@designos/config";
import { requestSpanMiddleware, type Metrics, type Tracing } from "@designos/observability";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { tenantMiddleware } from "./tenancy/tenant.middleware.js";
import { TenantResolver } from "./tenancy/tenant-resolver.js";
import { METRICS, TRACING } from "./tokens.js";

/** Shared by main.ts and the integration tests so both run the same pipeline. */
export function configureApp(app: NestExpressApplication): void {
  app.set("trust proxy", 1); // exactly one hop: cloudflared on the same host
  // A CSV import arrives as text inside JSON (at most 1 MB of file); everything else is far below this.
  app.useBodyParser("json", { limit: "2mb" });
  // A file that is attached (the signed copy of a contract) arrives as it is, not inside JSON. Only these kinds of
  // content are read this way; whether a route takes a file at all, and what the file really is, is the route's rule.
  app.useBodyParser("raw", { type: [...UPLOAD_TYPES], limit: UPLOAD_MAX_BYTES });
  const probes = ["/healthz", "/readyz", "/metrics"];
  // Measurement first, so every request is counted and traced, including 404s from tenant resolution.
  app.use(app.get<Metrics>(METRICS).middleware());
  app.use(requestSpanMiddleware(app.get<Tracing>(TRACING).tracer, probes));
  app.use(tenantMiddleware(app.get(TenantResolver)));
}
