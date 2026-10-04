import { Inject, Injectable } from "@nestjs/common";
import type { Db, TenantTx } from "@designos/db";
import { DB } from "../tokens.js";
import { requestContext } from "./tenant-context.js";

/** Tenant-scoped database access for the current request. Reuses the audit transaction on mutations. */
@Injectable()
export class TenantDb {
  constructor(@Inject(DB) private readonly db: Db) {}

  run<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    const ctx = requestContext.require();
    if (!ctx.tenant) throw new Error("Tenant-scoped database access outside a tenant request");
    if (ctx.tx) return fn(ctx.tx);
    return this.db.withTenant(ctx.tenant.id, fn);
  }
}
