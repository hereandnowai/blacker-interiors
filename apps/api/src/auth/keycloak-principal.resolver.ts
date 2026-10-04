import type { Db } from "@designos/db";
import type { VerifiedClaims } from "@designos/auth";
import type { Request } from "express";
import type { Principal } from "../tenancy/tenant-context.js";
import type { PrincipalResolver } from "./access.js";

/**
 * Bearer token -> verified Keycloak identity -> platform user. The token proves who the caller is; what they may do comes
 * from the tenant database (AccessGuard). Unknown users are not created implicitly: accounts are provisioned by invitation.
 */
export class KeycloakPrincipalResolver implements PrincipalResolver {
  constructor(
    private readonly verify: (token: string) => Promise<VerifiedClaims>,
    private readonly db: Pick<Db, "resolveUserForLogin">,
  ) {}

  async resolve(req: Request): Promise<Principal | null> {
    const match = /^Bearer\s+(\S+)$/i.exec(req.header("authorization") ?? "");
    if (!match?.[1]) return null;
    let claims: VerifiedClaims;
    try {
      claims = await this.verify(match[1]);
    } catch {
      return null;
    }
    const user = await this.db.resolveUserForLogin(claims.sub, claims.email ?? "", claims.emailVerified);
    if (!user) return null;
    return {
      userId: user.id,
      email: user.email,
      ...(user.platformRole ? { platformRole: user.platformRole } : {}),
    };
  }
}
