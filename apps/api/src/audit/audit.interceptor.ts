import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Db } from "@designos/db";
import type { Request } from "express";
import { from, lastValueFrom, type Observable } from "rxjs";
import { requestContext } from "../tenancy/tenant-context.js";
import { DB } from "../tokens.js";
import { AUDIT_ENTITY, type AuditEntityOptions } from "./audit.decorators.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CLAUDE.md: every mutation writes an audit event. For tenant-scoped mutations the handler and the audit write share
 * one transaction, so a mutation can never commit without its audit event (and a failed handler rolls back both).
 * Platform-scope mutations (super admin) get their own platform audit in S6.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const store = requestContext.get();
    if (!MUTATING.has(req.method) || !store?.tenant) return next.handle();

    const tenant = store.tenant;
    const meta = this.reflector.get<AuditEntityOptions | undefined>(AUDIT_ENTITY, context.getHandler());
    const controller = context
      .getClass()
      .name.replace(/Controller$/, "")
      .toLowerCase();
    const action = `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? req.path}`;

    return from(
      this.db.withTenant(tenant.id, async (tx) => {
        const result: unknown = await requestContext.run({ ...store, tx }, () =>
          lastValueFrom(next.handle(), { defaultValue: undefined }),
        );
        const asRecord = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
        const entityId = asRecord.id ?? req.params.id ?? req.params.key;
        await tx.audit_events.create({
          data: {
            tenant_id: tenant.id,
            actor_user_id: store.principal?.userId ?? null,
            actor_kind: store.principal ? "user" : "system",
            action,
            entity_type: meta?.type ?? controller,
            entity_id: typeof entityId === "string" ? entityId : null,
            ...(meta?.captureResult && result && typeof result === "object"
              ? { after: result as never }
              : {}),
            request_id: store.requestId,
            ip: req.ip ?? null,
            created_by: store.principal?.userId ?? null,
          },
        });
        return result;
      }),
    );
  }
}
