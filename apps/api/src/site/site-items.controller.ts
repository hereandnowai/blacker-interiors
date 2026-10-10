import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  raiseSiteItemSchema,
  reopenSiteItemSchema,
  safeFileName,
  SITE_ITEM_KINDS,
  SITE_ITEM_PHOTOS_MAX,
  SITE_ITEM_PRIORITIES,
  SITE_ITEM_STATUSES,
  siteItemNoteSchema,
  siteItemSchema,
  sniffUploadType,
  type RaiseSiteItemInput,
  type SiteItemInput,
  type SiteItemStatus,
} from "@designos/config";
import {
  addAttachment,
  attachmentKey,
  countSiteItems,
  crmSettings,
  deleteAttachment,
  findAttachments,
  findProjects,
  findSiteItems,
  moveSiteItem,
  raiseSiteItem,
  updateSiteItem,
  type SiteItemRow,
  type TenantTx,
} from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["edit", "photo", "fix", "close", "reopen"] as const;
const itemView = z.object({
  id: z.uuid(),
  project: z.object({ id: z.uuid(), name: z.string() }),
  kind: z.enum(SITE_ITEM_KINDS),
  /** Counted per project and kind: "Snag 3". */
  number: z.number().int(),
  title: z.string(),
  details: z.string().nullable(),
  location: z.string().nullable(),
  priority: z.enum(SITE_ITEM_PRIORITIES),
  assignedTo: z.string().nullable(),
  dueOn: z.iso.date().nullable(),
  status: z.enum(SITE_ITEM_STATUSES),
  /** Not closed, and its day has passed. */
  late: z.boolean(),
  raisedBy: z.string().nullable(),
  raisedAt: z.iso.datetime(),
  fixedBy: z.string().nullable(),
  fixedAt: z.iso.datetime().nullable(),
  fixNote: z.string().nullable(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
  closeNote: z.string().nullable(),
  reopenReason: z.string().nullable(),
  photos: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string(),
      contentType: z.enum(["image/jpeg", "image/png"]),
      bytes: z.number().int(),
      uploadedAt: z.iso.datetime(),
    }),
  ),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type ItemView = z.infer<typeof itemView>;
const count = z.object({ open: z.number().int(), fixed: z.number().int(), closed: z.number().int() });
const itemList = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  today: z.iso.date(),
  timezone: z.string(),
  counts: z.object({ snag: count, issue: count }),
  /** Without their photos; what is open first. */
  items: z.array(itemView.omit({ photos: true }).extend({ photoCount: z.number().int() })),
  /** Whether the caller may raise one. */
  canRaise: z.boolean(),
});
const listQuery = z.object({
  kind: z.enum(SITE_ITEM_KINDS).optional(),
  status: z.enum(SITE_ITEM_STATUSES).optional(),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const wrongState = (): ConflictException =>
  new ConflictException({
    code: "site_item_wrong_state",
    message: "It has moved on: it cannot take this step any more",
  });

/**
 * Snags and issues (PRD M13, Phase 5 S8). A snag is something not right in the work: whoever is on site raises
 * it and marks it fixed; whoever inspects (`site.manage`) closes it, or opens it again with the reason. An issue
 * stands in the way of the work: it is raised and then closed. Both carry photos. The sender may choose the id
 * of a new one and of a photo, so that sending the same thing twice changes nothing (P5-Q14). Those on the
 * project read; `site.write` raises and changes. Every mutation is audited.
 */
@ApiTags("site")
@Controller()
export class SiteItemsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canWrite: has("site.write"),
      canManage: has("site.manage"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(
    tx: TenantTx,
    projectId: string,
    what = "Project",
  ): Promise<{ id: string; name: string }> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound(what);
    return { id: project.id, name: project.name };
  }

  private async item(
    tx: TenantTx,
    id: string,
  ): Promise<{ row: SiteItemRow; project: { id: string; name: string } }> {
    const [row] = await findSiteItems(tx, { id });
    if (!row) throw notFound("Snag or issue");
    return { row, project: await this.project(tx, row.projectId, "Snag or issue") };
  }

  private async today(tx: TenantTx): Promise<{ today: string; timezone: string }> {
    const { timezone } = await crmSettings(tx, this.viewer().tenantId);
    return { today: new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date()), timezone };
  }

  private summary(row: SiteItemRow, project: { id: string; name: string }, today: string) {
    const v = this.viewer();
    const steps = new Set<(typeof STEPS)[number]>();
    if (v.canWrite && row.status !== "closed") {
      steps.add("edit");
      steps.add("photo");
      if (row.kind === "snag" && row.status === "open") steps.add("fix");
    }
    if (v.canManage) {
      if (row.status !== "closed") steps.add("close");
      if (row.status !== "open") steps.add("reopen");
    }
    return {
      id: row.id,
      project,
      kind: row.kind,
      number: row.seq,
      title: row.title,
      details: row.details,
      location: row.location,
      priority: row.priority,
      assignedTo: row.assignedTo,
      dueOn: row.dueOn,
      status: row.status,
      late: row.status !== "closed" && row.dueOn !== null && row.dueOn < today,
      raisedBy: row.raisedBy,
      raisedAt: row.createdAt.toISOString(),
      fixedBy: row.fixedBy,
      fixedAt: row.fixedAt?.toISOString() ?? null,
      fixNote: row.fixNote,
      closedBy: row.closedBy,
      closedAt: row.closedAt?.toISOString() ?? null,
      closeNote: row.closeNote,
      reopenReason: row.reopenReason,
      actions: STEPS.filter((step) => steps.has(step)),
    };
  }

  private async view(tx: TenantTx, id: string): Promise<ItemView> {
    const { row, project } = await this.item(tx, id);
    const photos = await findAttachments(tx, { kind: "site_item_photo", entityId: id });
    return {
      ...this.summary(row, project, (await this.today(tx)).today),
      photos: photos.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        contentType: f.contentType as "image/jpeg" | "image/png",
        bytes: f.bytes,
        uploadedAt: f.createdAt.toISOString(),
      })),
    };
  }

  private write(body: SiteItemInput) {
    return {
      title: body.title,
      details: body.details ?? null,
      location: body.location ?? null,
      priority: body.priority,
      assignedTo: body.assignedTo ?? null,
      dueOn: body.dueOn ?? null,
    };
  }

  @RequirePermissions("site.read")
  @Get("projects/:id/site-items")
  @ApiZodResponse(200, itemList)
  async list(
    @Param("id", idParam) id: string,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ): Promise<z.infer<typeof itemList>> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const { today, timezone } = await this.today(tx);
      const rows = await findSiteItems(tx, {
        projectId: id,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.status ? { status: q.status } : {}),
      });
      const counted = await countSiteItems(tx, id);
      const of = (kind: "snag" | "issue") =>
        Object.fromEntries(
          SITE_ITEM_STATUSES.map((status) => [
            status,
            counted.find((c) => c.kind === kind && c.status === status)?.n ?? 0,
          ]),
        ) as Record<SiteItemStatus, number>;
      return {
        project,
        today,
        timezone,
        counts: { snag: of("snag"), issue: of("issue") },
        items: rows.map((row) => ({ ...this.summary(row, project, today), photoCount: row.photos })),
        canRaise: this.viewer().canWrite,
      };
    });
  }

  /** Raises a snag or an issue. With an id that was used before for the same thing, nothing changes. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_item", captureResult: true })
  @Post("projects/:id/site-items")
  @HttpCode(200)
  @ApiZodBody(raiseSiteItemSchema)
  @ApiZodResponse(200, itemView)
  async raise(
    @Param("id", idParam) id: string,
    @ZodBody(raiseSiteItemSchema) body: RaiseSiteItemInput,
  ): Promise<ItemView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const raised = await raiseSiteItem(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        id: body.id ?? null,
        kind: body.kind,
        item: this.write(body),
      });
      if (!raised)
        throw new ConflictException({ code: "id_taken", message: "That id belongs to something else" });
      return this.view(tx, raised.id);
    });
  }

  @RequirePermissions("site.read")
  @Get("site-items/:itemId")
  @ApiZodResponse(200, itemView)
  async get(@Param("itemId", idParam) itemId: string): Promise<ItemView> {
    return this.tdb.run((tx) => this.view(tx, itemId));
  }

  /** Changes a snag or an issue that is not closed. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_item", captureResult: true })
  @Put("site-items/:itemId")
  @ApiZodBody(siteItemSchema)
  @ApiZodResponse(200, itemView)
  async update(
    @Param("itemId", idParam) itemId: string,
    @ZodBody(siteItemSchema) body: SiteItemInput,
  ): Promise<ItemView> {
    return this.tdb.run(async (tx) => {
      await this.item(tx, itemId);
      if (!(await updateSiteItem(tx, { id: itemId, item: this.write(body) }))) throw wrongState();
      return this.view(tx, itemId);
    });
  }

  private async move(
    itemId: string,
    to: SiteItemStatus,
    from: (row: SiteItemRow) => readonly SiteItemStatus[],
    note: string | null,
  ): Promise<ItemView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row } = await this.item(tx, itemId);
      const allowed = from(row);
      if (
        allowed.length === 0 ||
        !(await moveSiteItem(tx, { id: itemId, from: allowed, to, userId: v.userId, note }))
      )
        throw wrongState();
      return this.view(tx, itemId);
    });
  }

  /** Marks a snag as fixed, by whoever put it right. An issue is not fixed: it is closed. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_item" })
  @Post("site-items/:itemId/fix")
  @HttpCode(200)
  @ApiZodBody(siteItemNoteSchema)
  @ApiZodResponse(200, itemView)
  async fix(
    @Param("itemId", idParam) itemId: string,
    @ZodBody(siteItemNoteSchema) body: z.infer<typeof siteItemNoteSchema>,
  ): Promise<ItemView> {
    return this.move(itemId, "fixed", (row) => (row.kind === "snag" ? ["open"] : []), body.note ?? null);
  }

  /** Closes a snag that was put right, or an issue that no longer stands in the way. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "site_item" })
  @Post("site-items/:itemId/close")
  @HttpCode(200)
  @ApiZodBody(siteItemNoteSchema)
  @ApiZodResponse(200, itemView)
  async close(
    @Param("itemId", idParam) itemId: string,
    @ZodBody(siteItemNoteSchema) body: z.infer<typeof siteItemNoteSchema>,
  ): Promise<ItemView> {
    return this.move(itemId, "closed", () => ["open", "fixed"], body.note ?? null);
  }

  /** Opens a snag or an issue again, with the reason: the fix did not hold, or it was closed too soon. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "site_item" })
  @Post("site-items/:itemId/reopen")
  @HttpCode(200)
  @ApiZodBody(reopenSiteItemSchema)
  @ApiZodResponse(200, itemView)
  async reopen(
    @Param("itemId", idParam) itemId: string,
    @ZodBody(reopenSiteItemSchema) body: z.infer<typeof reopenSiteItemSchema>,
  ): Promise<ItemView> {
    return this.move(itemId, "open", () => ["fixed", "closed"], body.reason);
  }

  /**
   * Adds a photo: a JPEG or a PNG as the body of the request, its name in the `X-File-Name` header
   * (percent-encoded). The sender chooses the photo's id; sending the same photo again changes nothing.
   */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_item_photo" })
  @Post("site-items/:itemId/photos/:photoId")
  @HttpCode(200)
  @ApiZodResponse(200, itemView)
  async addPhoto(
    @Param("itemId", idParam) itemId: string,
    @Param("photoId", idParam) photoId: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
  ): Promise<ItemView> {
    const v = this.viewer();
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the photo as the body of the request",
      });
    const type = sniffUploadType(body);
    if (type !== "image/jpeg" && type !== "image/png")
      throw new BadRequestException({ code: "file_kind", message: "A photo is a JPEG or a PNG" });
    let typed = "";
    try {
      typed = decodeURIComponent(rawName ?? "");
    } catch {
      typed = "";
    }
    const tooMany = (): ConflictException =>
      new ConflictException({
        code: "too_many_files",
        message: `It carries at most ${String(SITE_ITEM_PHOTOS_MAX)} photos`,
      });
    const done = await this.tdb.run(async (tx) => {
      const { row } = await this.item(tx, itemId);
      const photos = await findAttachments(tx, { kind: "site_item_photo", entityId: itemId });
      // The same photo sent again (a phone that did not hear the answer): nothing to do.
      if (photos.some((f) => f.id === photoId)) return this.view(tx, itemId);
      if (row.status === "closed") throw wrongState();
      if (photos.length >= SITE_ITEM_PHOTOS_MAX) throw tooMany();
      return null;
    });
    if (done) return done;
    const key = attachmentKey(v.tenantId, "site_item_photo", itemId, photoId, type);
    // The file first, then the row that points at it: a row never points at nothing.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The photo cannot be kept right now. Please try again in a moment.",
      });
    });
    try {
      return await this.tdb.run(async (tx) => {
        await this.item(tx, itemId);
        const added = await addAttachment(tx, {
          id: photoId,
          tenantId: v.tenantId,
          userId: v.userId,
          kind: "site_item_photo",
          entityId: itemId,
          fileName: safeFileName(typed, type),
          contentType: type,
          bytes: body.length,
          sha256: createHash("sha256").update(body).digest("hex"),
          objectKey: key,
          max: SITE_ITEM_PHOTOS_MAX,
        });
        if (!added) throw tooMany();
        return this.view(tx, itemId);
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  /** A photo as it was added, checked against the checksum that was recorded then. */
  @RequirePermissions("site.read")
  @Get("site-items/:itemId/photos/:photoId/file")
  @ApiProduces("image/jpeg", "image/png")
  @ApiResponse({ status: 200, description: "The photo" })
  async photoFile(
    @Param("itemId", idParam) itemId: string,
    @Param("photoId", idParam) photoId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      await this.item(tx, itemId);
      const [file] = await findAttachments(tx, { kind: "site_item_photo", entityId: itemId, id: photoId });
      if (!file) throw notFound("Photo");
      return file;
    });
    const file = await this.storage.get(found.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The photo cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== found.sha256)
      throw new ConflictException({
        code: "file_damaged",
        message: "The stored photo is missing or has changed",
      });
    res.setHeader("Content-Type", found.contentType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${found.fileName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** Removes a photo that was added by mistake. The audit log keeps that it was there. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_item_photo" })
  @Delete("site-items/:itemId/photos/:photoId")
  @HttpCode(200)
  @ApiZodResponse(200, itemView)
  async removePhoto(
    @Param("itemId", idParam) itemId: string,
    @Param("photoId", idParam) photoId: string,
  ): Promise<ItemView> {
    const { view, stale } = await this.tdb.run(async (tx) => {
      const { row } = await this.item(tx, itemId);
      if (row.status === "closed") throw wrongState();
      const stale = await deleteAttachment(tx, { kind: "site_item_photo", entityId: itemId, id: photoId });
      if (!stale) throw notFound("Photo");
      return { view: await this.view(tx, itemId), stale };
    });
    await this.storage.delete(stale).catch(() => undefined);
    return view;
  }
}
