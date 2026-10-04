import { requestSpanMiddleware, type Metrics, type Tracing } from "@designos/observability";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { tenantMiddleware } from "./tenancy/tenant.middleware.js";
import { TenantResolver } from "./tenancy/tenant-resolver.js";
import { METRICS, TRACING } from "./tokens.js";

/** Shared by main.ts and the integration tests so both run the same pipeline. */
export function configureApp(app: NestExpressApplication): void {
  app.set("trust proxy", 1); // exactly one hop: cloudflared on the same host
  const probes = ["/healthz", "/readyz", "/metrics"];
  // Measurement first, so every request is counted and traced, including 404s from tenant resolution.
  app.use(app.get<Metrics>(METRICS).middleware());
  app.use(requestSpanMiddleware(app.get<Tracing>(TRACING).tracer, probes));
  app.use(tenantMiddleware(app.get(TenantResolver)));
}
