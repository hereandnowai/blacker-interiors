import { createHash, randomBytes } from "node:crypto";
import {
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { consumeMagicLink, MagicLinkError } from "@designos/auth";
import {
  clientOfSubject,
  PORTAL_LINK_PURPOSE,
  PORTAL_SESSION_DAYS,
  portalSignInSchema,
  type PortalSignInInput,
} from "@designos/config";
import {
  createMagicLinkStore,
  createPortalSession,
  endPortalSession,
  findClients,
  findProjects,
  usePortalSession,
  type Db,
  type TenantTx,
} from "@designos/db";
import type { Request } from "express";
import { z } from "zod";
import { Public } from "../auth/access.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import type { RateLimiter } from "../public/rate-limiter.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { DB, RATE_LIMITER } from "../tokens.js";

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

const signedInView = z.object({
  /** The session's secret, for the cookie. Handed out here once; only its hash is kept. */
  secret: z.string(),
  expiresAt: z.iso.datetime(),
});
const meView = z.object({
  workspace: z.object({ name: z.string() }),
  client: z.object({ name: z.string() }),
  projects: z.array(
    z.object({ id: z.uuid(), name: z.string(), status: z.string(), since: z.iso.datetime() }),
  ),
});
type MeView = z.infer<typeof meView>;

/**
 * The client portal (PRD M6; Phase 3 S9; ADR-0002): what a client of the workspace reaches without an account.
 * These routes carry no staff sign-in. A client comes in by a link that is good once and is then known by a
 * session secret in a cookie that only our own web server reads and passes on. Everything a session may read
 * hangs on its client: a project is only ever looked up as one of that client's own.
 */
@ApiTags("portal")
@Controller("public/portal")
export class PortalController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(DB) private readonly db: Db,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private address(req: Request, forwarded: string | undefined): string {
    const first = (forwarded ?? req.ip ?? "").split(",")[0]?.trim().slice(0, 64) ?? "";
    return first === "" ? "unknown" : first;
  }

  /** The session behind the request, or "sign in again". The same answer whatever was wrong with it. */
  private async session(tx: TenantTx, req: Request, secret: string | undefined) {
    const found =
      secret && /^[A-Za-z0-9_-]{43}$/.test(secret)
        ? await usePortalSession(tx, { tokenHash: sha256(secret), host: req.hostname })
        : null;
    if (!found) throw new UnauthorizedException({ code: "portal_signed_out", message: "Sign in again" });
    return found;
  }

  /** Whose portal this is: what the sign-in page says before anyone is signed in. */
  @Public()
  @Get("workspace")
  @ApiZodResponse(200, z.object({ name: z.string() }))
  async workspace(): Promise<{ name: string }> {
    const tenantId = requestContext.requireTenant().id;
    const tenant = await this.tdb.run((tx) =>
      tx.tenants.findUnique({ where: { id: tenantId }, select: { name: true } }),
    );
    return { name: tenant?.name ?? "" };
  }

  /**
   * Trades a link for a session. The link is spent whatever comes of it: used twice, too late, or opened on
   * another address than it was made for, it signs nobody in, and the answer does not say which it was.
   */
  @Public()
  @Post("sessions")
  @HttpCode(201)
  @ApiZodBody(portalSignInSchema)
  @ApiZodResponse(201, signedInView, "Created")
  async signIn(
    @ZodBody(portalSignInSchema) body: PortalSignInInput,
    @Req() req: Request,
    @Headers("x-client-ip") forwarded?: string,
  ): Promise<z.infer<typeof signedInView>> {
    const tenantId = requestContext.requireTenant().id;
    // Guessing a link is hopeless (256 bits), but nobody needs more than a few tries either.
    if (!(await this.limiter.hit(`portal:signin:${tenantId}:${this.address(req, forwarded)}`, 20, 600)))
      throw new HttpException(
        { code: "rate_limited", message: "Too many requests. Please try again later." },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const refused = new UnauthorizedException({
      code: "portal_link_not_good",
      message: "This link cannot be used. Ask for a new one.",
    });
    // The link is spent in a transaction of its own, done before anything else is decided: a refusal rolls the
    // request's work back, and it must not hand a spent link back with it.
    const link = await this.db.withTenant(tenantId, async (tx) => {
      try {
        return await consumeMagicLink(createMagicLinkStore(tx, tenantId), {
          token: body.token,
          host: req.hostname,
        });
      } catch (err) {
        if (err instanceof MagicLinkError) return null;
        throw err;
      }
    });
    const clientId = link?.purpose === PORTAL_LINK_PURPOSE ? clientOfSubject(link.subject) : null;
    if (!clientId) throw refused;
    const secret = randomBytes(32).toString("base64url");
    return this.tdb.run(async (tx) => {
      const [client] = await findClients(tx, { id: clientId });
      if (!client) throw refused;
      const made = await createPortalSession(tx, {
        tenantId,
        clientId,
        tokenHash: sha256(secret),
        host: req.hostname,
        days: PORTAL_SESSION_DAYS,
      });
      await tx.audit_events.create({
        data: {
          tenant_id: tenantId,
          actor_kind: "client",
          action: "portal.signed_in",
          entity_type: "client",
          entity_id: clientId,
          after: { sessionId: made.id },
        },
      });
      return { secret, expiresAt: made.expiresAt.toISOString() };
    });
  }

  /** Who is signed in, and their projects with this firm. */
  @Public()
  @Get("me")
  @ApiZodResponse(200, meView)
  me(@Req() req: Request, @Headers("x-portal-session") secret?: string): Promise<MeView> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const session = await this.session(tx, req, secret);
      const [client] = await findClients(tx, { id: session.clientId });
      const tenant = await tx.tenants.findUnique({ where: { id: tenantId }, select: { name: true } });
      if (!client || !tenant)
        throw new UnauthorizedException({ code: "portal_signed_out", message: "Sign in again" });
      const projects = await findProjects(tx, { clientId: client.id, limit: 100 });
      return {
        workspace: { name: tenant.name },
        client: { name: client.name },
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          status: p.status,
          since: p.createdAt.toISOString(),
        })),
      };
    });
  }

  /** Signs out: this session is over. Said twice, it is still over. */
  @Public()
  @Delete("sessions/current")
  @HttpCode(204)
  async signOut(@Headers("x-portal-session") secret?: string): Promise<void> {
    if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return;
    await this.tdb.run((tx) => endPortalSession(tx, { tokenHash: sha256(secret) }));
  }
}
