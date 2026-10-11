import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { issueMagicLink } from "@designos/auth";
import { PORTAL_LINK_HOURS_INVITED, PORTAL_LINK_PURPOSE, portalSubject } from "@designos/config";
import {
  createMagicLinkStore,
  endPortalAccess,
  findClients,
  portalAccessOf,
  type TenantTx,
} from "@designos/db";
import type { Request } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const accessView = z.object({
  /** Devices the client is signed in on now. */
  sessions: z.number().int(),
  lastSeenAt: z.iso.datetime().nullable(),
  /** Links that were made and not used yet. */
  openLinks: z.number().int(),
});
const linkView = z.object({
  /** The secret that goes into the link. Handed out here once and kept nowhere: only its hash is stored. */
  token: z.string(),
  expiresAt: z.iso.datetime(),
});

/**
 * Staff let a client into the portal (PRD M6; Phase 3 S9; ADR-0002). A client has no password and no account
 * with the identity provider: staff make a link that is good once and send it themselves (WhatsApp, usually).
 * It signs in whoever opens it first, on the address it was made for, as that client. Staff can also end
 * every session of a client, which also spoils the links that were not used yet.
 */
@ApiTags("clients")
@Controller("clients")
export class PortalAccessController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  /** The client, if the caller may see it; otherwise "not found", as on the client's own page. */
  private async client(tx: TenantTx, id: string): Promise<{ id: string; subject: string }> {
    const ctx = requestContext.require();
    const seesAll = ctx.permissions?.has("clients.read_all") ?? false;
    const [client] = await findClients(tx, {
      id,
      ...(seesAll ? {} : { visibleToOwner: ctx.principal?.userId ?? "" }),
    });
    if (!client) throw new NotFoundException({ code: "not_found", message: "Client not found" });
    return { id: client.id, subject: portalSubject(client.id) };
  }

  @RequirePermissions("clients.read")
  @Get(":id/portal")
  @ApiZodResponse(200, accessView)
  access(@Param("id", idParam) id: string): Promise<z.infer<typeof accessView>> {
    return this.tdb.run(async (tx) => {
      const client = await this.client(tx, id);
      const now = await portalAccessOf(tx, { clientId: client.id, subject: client.subject });
      return {
        sessions: now.sessions,
        lastSeenAt: now.lastSeenAt?.toISOString() ?? null,
        openLinks: now.openLinks,
      };
    });
  }

  /** Makes a sign-in link for the client: good once, for three days, on the address this request came to. */
  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "client" })
  @Post(":id/portal-links")
  @ApiZodResponse(201, linkView, "Created")
  link(@Param("id", idParam) id: string, @Req() req: Request): Promise<z.infer<typeof linkView>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const client = await this.client(tx, id);
      const made = await issueMagicLink(createMagicLinkStore(tx, tenantId), {
        subject: client.subject,
        purpose: PORTAL_LINK_PURPOSE,
        host: req.hostname,
        ttlSeconds: PORTAL_LINK_HOURS_INVITED * 3_600,
      });
      return { token: made.token, expiresAt: made.expiresAt.toISOString() };
    });
  }

  /** Ends every session of the client and spoils the links that were not used yet. */
  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "client" })
  @Delete(":id/portal-sessions")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ ended: z.number().int() }))
  end(@Param("id", idParam) id: string): Promise<{ ended: number }> {
    return this.tdb.run(async (tx) => {
      const client = await this.client(tx, id);
      return { ended: await endPortalAccess(tx, { clientId: client.id, subject: client.subject }) };
    });
  }
}
