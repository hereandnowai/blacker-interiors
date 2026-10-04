import { SetMetadata } from "@nestjs/common";
import type { Principal } from "../tenancy/tenant-context.js";
import type { Request } from "express";

export const IS_PUBLIC = "designos:public";
export const PERMISSIONS_KEY = "designos:permissions";
export const MEMBER_ONLY = "designos:member";

/** Route needs no authentication (health, login redirect). Everything else is default-deny. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);
/** Route needs every listed permission in the current tenant. */
export const RequirePermissions = (...permissions: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSIONS_KEY, permissions);
/** Route needs an active membership in the current tenant but no specific permission. */
export const TenantMember = (): MethodDecorator & ClassDecorator => SetMetadata(MEMBER_ONLY, true);

/** Implemented by Keycloak JWT verification in S5. Returns null when the request carries no valid credentials. */
export interface PrincipalResolver {
  resolve(req: Request): Promise<Principal | null>;
}

export class NullPrincipalResolver implements PrincipalResolver {
  resolve(): Promise<Principal | null> {
    return Promise.resolve(null);
  }
}
