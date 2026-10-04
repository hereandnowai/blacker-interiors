import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { PRINCIPAL_RESOLVER } from "../tokens.js";
import { IS_PUBLIC, MEMBER_ONLY, PERMISSIONS_KEY, type PrincipalResolver } from "./access.js";

/**
 * Global guard, default-deny. Every route must declare @Public(), @TenantMember() or @RequirePermissions(...).
 * Permissions come from the tenant database (membership -> role -> role_permissions), never from the token.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PRINCIPAL_RESOLVER) private readonly resolver: PrincipalResolver,
    @Inject(TenantDb) private readonly tenantDb: TenantDb,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets)) return true;

    const required = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, targets);
    const memberOnly = this.reflector.getAllAndOverride<boolean | undefined>(MEMBER_ONLY, targets);
    if (!required && !memberOnly) {
      throw new ForbiddenException({ code: "no_access_policy", message: "Route has no access policy" });
    }

    const req = context.switchToHttp().getRequest<Request>();
    const principal = await this.resolver.resolve(req);
    if (!principal)
      throw new UnauthorizedException({ code: "unauthenticated", message: "Authentication required" });

    const ctx = requestContext.require();
    ctx.principal = principal;
    if (!ctx.tenant) {
      throw new ForbiddenException({ code: "tenant_required", message: "This route needs a tenant" });
    }

    const membership = await this.tenantDb.run((tx) =>
      tx.memberships.findFirst({
        where: { user_id: principal.userId, status: "active" },
        select: { roles: { select: { key: true, role_permissions: { select: { permission: true } } } } },
      }),
    );
    if (!membership) {
      throw new ForbiddenException({ code: "not_a_member", message: "No active membership in this tenant" });
    }
    const permissions = new Set(membership.roles.role_permissions.map((p) => p.permission));
    ctx.permissions = permissions;
    ctx.roleKey = membership.roles.key;

    const missing = (required ?? []).filter((p) => !permissions.has(p));
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: "missing_permission",
        message: "Missing permission",
        details: { missing },
      });
    }
    return true;
  }
}
