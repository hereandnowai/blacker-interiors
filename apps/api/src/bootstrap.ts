import type { NestExpressApplication } from "@nestjs/platform-express";
import { tenantMiddleware } from "./tenancy/tenant.middleware.js";
import { TenantResolver } from "./tenancy/tenant-resolver.js";

/** Shared by main.ts and the integration tests so both run the same pipeline. */
export function configureApp(app: NestExpressApplication): void {
  app.set("trust proxy", 1); // exactly one hop: cloudflared on the same host
  app.use(tenantMiddleware(app.get(TenantResolver)));
}
