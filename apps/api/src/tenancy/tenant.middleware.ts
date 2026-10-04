import { randomUUID } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { requestContext } from "./tenant-context.js";
import type { TenantResolver } from "./tenant-resolver.js";

/** Liveness and readiness carry no data and must work from any Host (container probes, uptime checks). */
export const INFRA_PATHS = new Set(["/healthz", "/readyz", "/metrics"]);

/**
 * Plain Express middleware mounted at the root before Nest's router (see configureApp). It is not a Nest class
 * middleware on purpose: Express `use()` strips the mount path from req.url, which would break /t/<slug> rewriting.
 */
export function tenantMiddleware(resolver: TenantResolver): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incoming = req.header("x-request-id");
    const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader("x-request-id", requestId);

    const queryIndex = req.url.indexOf("?");
    const path = queryIndex === -1 ? req.url : req.url.slice(0, queryIndex);
    const query = queryIndex === -1 ? "" : req.url.slice(queryIndex);

    if (INFRA_PATHS.has(path)) {
      requestContext.run({ requestId }, () => {
        next();
      });
      return;
    }

    resolver
      .resolve(req.headers.host, path)
      .then((r) => {
        if (r.kind === "not_found") {
          res.status(404).json({ error: { code: "not_found", message: "Not found", requestId } });
          return;
        }
        if (r.kind === "tenant") {
          req.url = r.path + query; // strip /t/<slug> so controllers never see the prefix
          requestContext.run(
            { requestId, tenant: { id: r.tenant.id, slug: r.tenant.slug, source: r.source } },
            () => {
              next();
            },
          );
          return;
        }
        requestContext.run({ requestId }, () => {
          next();
        });
      })
      .catch(next);
  };
}
