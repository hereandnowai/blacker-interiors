import { AsyncLocalStorage } from "node:async_hooks";
import type { TenantTx } from "@designos/db";

export interface RequestTenant {
  id: string;
  slug: string;
  /** How the tenant was identified: custom hostname or /t/<slug> on the platform domain. */
  source: "host" | "path";
}

export interface Principal {
  userId: string;
  email: string;
  platformRole?: "super_admin" | "support_agent";
}

export interface RequestContext {
  requestId: string;
  /** Present on tenant-scoped requests; absent on platform-scope requests (health, login, super admin). */
  tenant?: RequestTenant;
  /** Set for the duration of a mutating request so the handler and the audit write share one transaction. */
  tx?: TenantTx;
  principal?: Principal;
  permissions?: ReadonlySet<string>;
  roleKey?: string;
}

const als = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run: <T>(ctx: RequestContext, fn: () => T): T => als.run(ctx, fn),
  get: (): RequestContext | undefined => als.getStore(),
  require: (): RequestContext => {
    const ctx = als.getStore();
    if (!ctx) throw new Error("No request context");
    return ctx;
  },
  requireTenant: (): RequestTenant => {
    const t = als.getStore()?.tenant;
    if (!t) throw new Error("No tenant in request context");
    return t;
  },
};
