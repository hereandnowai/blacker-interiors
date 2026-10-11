import { createHash } from "node:crypto";
import {
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  DESIGN_CLIENT_DECISIONS,
  designClientDecisionSchema,
  type DesignClientDecisionInput,
} from "@designos/config";
import {
  decideDesignAsClient,
  findDesignPictures,
  findDesigns,
  findProjects,
  findReadyDocuments,
  notifyDesignAnswered,
  type DesignRow,
  type TenantTx,
} from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Request, Response } from "express";
import { z } from "zod";
import { Public } from "../auth/access.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { PrintedDocuments, printedFileName } from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";
import { portalSession } from "./portal-session.js";

const idParam = new ZodValidationPipe(z.uuid());

const designView = z.object({
  id: z.uuid(),
  name: z.string(),
  version: z.number().int(),
  style: z.string().nullable(),
  palette: z.array(z.string()),
  brief: z.string().nullable(),
  /** Room by room, in the designer's words. No sizes for building and no prices: those are the quote's. */
  rooms: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      finishes: z.string().nullable(),
      lighting: z.string().nullable(),
      ceiling: z.string().nullable(),
      flooring: z.string().nullable(),
      walls: z.string().nullable(),
      notes: z.string().nullable(),
      items: z.array(z.object({ description: z.string(), quantity: z.string() })),
    }),
  ),
  /** The pictures the designer put into the deck, in their order. */
  pictures: z.array(z.object({ id: z.uuid(), title: z.string() })),
  /** Whether the design's deck has been printed and can be downloaded. */
  deck: z.boolean(),
  /** The client's answer to this version, once given. */
  decision: z
    .object({
      decision: z.enum(DESIGN_CLIENT_DECISIONS),
      decidedAt: z.iso.datetime(),
      note: z.string().nullable(),
    })
    .nullable(),
});
type DesignView = z.infer<typeof designView>;

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
/** A quantity without zeros at its end: "2.000" is "2". */
const tidy = (decimal: string): string => (decimal.includes(".") ? decimal.replace(/\.?0+$/, "") : decimal);

/**
 * A design as its client sees it in the portal, and the client's answer (PRD M6 "approval"; Phase 3 S9). A
 * design is only ever the client's to see when the firm approved it and showed it to them, and only as a design
 * of one of that client's own projects. What they see is the designer's words and pictures: no price is part of
 * a design. They answer once for each showing: yes, or what should change.
 */
@ApiTags("portal")
@Controller("public/portal/projects/:id/designs")
export class PortalDesignController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  /** The design, if it is shown to the signed-in client and belongs to this project of theirs. */
  private async design(
    tx: TenantTx,
    req: Request,
    secret: string | undefined,
    projectId: string,
    designId: string,
  ): Promise<{ row: DesignRow; clientId: string }> {
    const session = await portalSession(tx, req, secret);
    const [project] = await findProjects(tx, { id: projectId, clientId: session.clientId });
    if (!project) throw notFound("Project");
    const [row] = await findDesigns(tx, { id: designId });
    if (row?.projectId !== project.id || row.client.sharedAt === null) throw notFound("Design");
    return { row, clientId: session.clientId };
  }

  private async view(tx: TenantTx, row: DesignRow): Promise<DesignView> {
    const pictures = (await findDesignPictures(tx, row.id)).filter((p) => p.inDeck);
    const decks = await findReadyDocuments(tx, { kind: "design_deck", entityIds: [row.id] });
    // An answer stands only for the version it was about: after a new showing there is none yet.
    const answered =
      row.client.decision && row.client.decidedAt && row.client.decisionVersion === row.version
        ? {
            decision: row.client.decision,
            decidedAt: row.client.decidedAt.toISOString(),
            note: row.client.note,
          }
        : null;
    return {
      id: row.id,
      name: row.name,
      version: row.version,
      style: row.style,
      palette: row.palette,
      brief: row.brief,
      rooms: row.rooms.map((room) => ({
        name: room.name,
        type: room.type,
        finishes: room.finishes,
        lighting: room.lighting,
        ceiling: room.ceiling,
        flooring: room.flooring,
        walls: room.walls,
        notes: room.notes,
        items: room.items.map((item) => ({ description: item.description, quantity: tidy(item.quantity) })),
      })),
      pictures: pictures.map((p) => ({ id: p.id, title: p.title })),
      deck: decks.length > 0,
      decision: answered,
    };
  }

  @Public()
  @Get(":designId")
  @ApiZodResponse(200, designView)
  get(
    @Param("id", idParam) id: string,
    @Param("designId", idParam) designId: string,
    @Req() req: Request,
    @Headers("x-portal-session") secret?: string,
  ): Promise<DesignView> {
    return this.tdb.run(async (tx) => this.view(tx, (await this.design(tx, req, secret, id, designId)).row));
  }

  /**
   * The client's answer: they approve the design as it is, or ask for changes and say which. Once for each
   * showing; said again, it is refused. Written to the audit log as the client's own doing.
   */
  @Public()
  @Post(":designId/decision")
  @HttpCode(200)
  @ApiZodBody(designClientDecisionSchema)
  @ApiZodResponse(200, designView)
  decide(
    @Param("id", idParam) id: string,
    @Param("designId", idParam) designId: string,
    @ZodBody(designClientDecisionSchema) body: DesignClientDecisionInput,
    @Req() req: Request,
    @Headers("x-portal-session") secret?: string,
  ): Promise<DesignView> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const { row, clientId } = await this.design(tx, req, secret, id, designId);
      const version = await decideDesignAsClient(tx, {
        id: row.id,
        decision: body.decision,
        note: body.note,
      });
      if (version === null)
        throw new ConflictException({
          code: "design_answered",
          message: "This design has been answered already",
        });
      await tx.audit_events.create({
        data: {
          tenant_id: tenantId,
          actor_kind: "client",
          action: body.decision === "approved" ? "portal.design.approved" : "portal.design.changes_requested",
          entity_type: "design",
          entity_id: row.id,
          // Who and which version; what they wrote stays with the design.
          after: { clientId, version, withNote: body.note !== null },
        },
      });
      // Whoever showed it, and the designer, are told; in the same transaction, so an answer never goes unnoticed.
      await notifyDesignAnswered(tx, { designId: row.id });
      const [now] = await findDesigns(tx, { id: row.id });
      return this.view(tx, now ?? row);
    });
  }

  /** One of the design's pictures: only those the designer put into the deck. */
  @Public()
  @Get(":designId/pictures/:pictureId")
  @ApiProduces("image/jpeg", "image/png")
  @ApiResponse({ status: 200, description: "The picture" })
  async picture(
    @Param("id", idParam) id: string,
    @Param("designId", idParam) designId: string,
    @Param("pictureId", idParam) pictureId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-portal-session") secret?: string,
  ): Promise<StreamableFile> {
    const picture = await this.tdb.run(async (tx) => {
      const { row } = await this.design(tx, req, secret, id, designId);
      const found = (await findDesignPictures(tx, row.id)).find((p) => p.id === pictureId && p.inDeck);
      if (!found) throw notFound("Picture");
      return found;
    });
    const file = await this.storage.get(picture.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== picture.sha256)
      throw notFound("Picture");
    res.setHeader("Content-Type", picture.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** The design's deck as a PDF: one that was printed already. */
  @Public()
  @Get(":designId/deck")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The design's deck" })
  async deck(
    @Param("id", idParam) id: string,
    @Param("designId", idParam) designId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("locale", new ZodValidationPipe(z.string().max(8).optional())) locale?: string,
    @Headers("x-portal-session") secret?: string,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      const { row } = await this.design(tx, req, secret, id, designId);
      const ready = await findReadyDocuments(tx, { kind: "design_deck", entityIds: [row.id] });
      const document = ready.find((d) => d.locale === locale) ?? ready[0];
      if (!document) throw new ConflictException({ code: "not_ready", message: "No PDF yet" });
      return { row, document };
    });
    return this.printed.send(
      res,
      found.document,
      printedFileName(`${found.row.name}-v${String(found.row.version)}`, found.document.locale, "design"),
    );
  }
}
