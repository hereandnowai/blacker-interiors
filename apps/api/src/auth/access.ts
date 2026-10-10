import { SetMetadata } from "@nestjs/common";
import type { Principal } from "../tenancy/tenant-context.js";
import type { Request } from "express";

export const IS_PUBLIC = "designos:public";
export const PERMISSIONS_KEY = "designos:permissions";
export const MEMBER_ONLY = "designos:member";
export const AUTHENTICATED_ONLY = "designos:authenticated";
export const PLATFORM_ONLY = "designos:platform";
export const AI_WORKER_ONLY = "designos:ai-worker";

/** Route needs no authentication (health, login redirect). Everything else is default-deny. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);
/** Route needs every listed permission in the current tenant. */
export const RequirePermissions = (...permissions: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSIONS_KEY, permissions);
/** Route needs an active membership in the current tenant but no specific permission. */
export const TenantMember = (): MethodDecorator & ClassDecorator => SetMetadata(MEMBER_ONLY, true);

/** Route needs a signed-in user but no tenant (tenant switcher). */
export const Authenticated = (): MethodDecorator & ClassDecorator => SetMetadata(AUTHENTICATED_ONLY, true);
/** Platform administration: super admin only, platform host only (never reachable through a tenant hostname). */
export const PlatformOnly = (): MethodDecorator & ClassDecorator => SetMetadata(PLATFORM_ONLY, true);

/**
 * The Python AI worker's own addresses: no person may call them. They exist only on the platform host, only when
 * `AI_WORKER_TOKEN` is set, and only for a caller that shows it.
 */
export const AiWorkerOnly = (): MethodDecorator & ClassDecorator => SetMetadata(AI_WORKER_ONLY, true);

/** Implemented by Keycloak JWT verification in S5. Returns null when the request carries no valid credentials. */
export interface PrincipalResolver {
  resolve(req: Request): Promise<Principal | null>;
}

export class NullPrincipalResolver implements PrincipalResolver {
  resolve(): Promise<Principal | null> {
    return Promise.resolve(null);
  }
}
