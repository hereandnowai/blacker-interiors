import { createHash } from "node:crypto";
import { UnauthorizedException } from "@nestjs/common";
import { usePortalSession, type PortalSessionRow, type TenantTx } from "@designos/db";
import type { Request } from "express";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
export const PORTAL_SECRET = /^[A-Za-z0-9_-]{43}$/;

export const signedOut = (): UnauthorizedException =>
  new UnauthorizedException({ code: "portal_signed_out", message: "Sign in again" });

/**
 * The client's session behind a portal request, or "sign in again": the same answer whatever was wrong with it
 * (no secret, a wrong one, one for another address or workspace, ended, run out).
 */
export async function portalSession(
  tx: TenantTx,
  req: Request,
  secret: string | undefined,
): Promise<PortalSessionRow> {
  const found =
    secret && PORTAL_SECRET.test(secret)
      ? await usePortalSession(tx, { tokenHash: sha256(secret), host: req.hostname })
      : null;
  if (!found) throw signedOut();
  return found;
}
