import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Env } from "@designos/config";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { ENV, PRINCIPAL_RESOLVER } from "../tokens.js";
import {
  AI_WORKER_ONLY,
  AUTHENTICATED_ONLY,
  IS_PUBLIC,
  MEMBER_ONLY,
  PERMISSIONS_KEY,
  PLATFORM_ONLY,
  type PrincipalResolver,
} from "./access.js";

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();
/** Compares two secrets without telling, by how long it takes, how much of a wrong one was right. */
const sameSecret = (shown: string, kept: string): boolean => timingSafeEqual(digest(shown), digest(kept));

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
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets)) return true;

    if (this.reflector.getAllAndOverride<boolean | undefined>(AI_WORKER_ONLY, targets)) {
      // Not found for everyone else: a workspace's address, no token set, or the wrong one shown.
      const shown = /^Bearer (.+)$/.exec(
        context.switchToHttp().getRequest<Request>().header("authorization") ?? "",
      )?.[1];
      const kept = this.env.AI_WORKER_TOKEN;
      if (requestContext.require().tenant || !kept || !shown || !sameSecret(shown, kept))
        throw new NotFoundException({ code: "not_found", message: "Not found" });
      return true;
    }

    const required = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, targets);
    const memberOnly = this.reflector.getAllAndOverride<boolean | undefined>(MEMBER_ONLY, targets);
    const authenticatedOnly = this.reflector.getAllAndOverride<boolean | undefined>(
      AUTHENTICATED_ONLY,
      targets,
    );
    const platformOnly = this.reflector.getAllAndOverride<boolean | undefined>(PLATFORM_ONLY, targets);
    if (!required && !memberOnly && !authenticatedOnly && !platformOnly) {
      throw new ForbiddenException({ code: "no_access_policy", message: "Route has no access policy" });
    }

    const req = context.switchToHttp().getRequest<Request>();
    const principal = await this.resolver.resolve(req);
    if (!principal)
      throw new UnauthorizedException({ code: "unauthenticated", message: "Authentication required" });

    const ctx = requestContext.require();
    ctx.principal = principal;
    if (platformOnly) {
      // Platform administration exists only on the platform host; a tenant hostname must not even acknowledge it.
      if (ctx.tenant) throw new NotFoundException({ code: "not_found", message: "Not found" });
      if (principal.platformRole !== "super_admin") {
        throw new ForbiddenException({ code: "platform_admin_required", message: "Super admin only" });
      }
      return true;
    }
    if (authenticatedOnly) return true;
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
