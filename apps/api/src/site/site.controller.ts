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
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { money, moneyFromDecimal, moneyToFixed } from "@designos/calc";
import {
  ATTENDANCE_STATUSES,
  attendanceSchema,
  safeFileName,
  SITE_PHOTOS_MAX,
  siteDaySchema,
  siteLogSchema,
  sniffUploadType,
  type AttendanceInput,
  type SiteLogInput,
} from "@designos/config";
import {
  addAttachment,
  attachmentKey,
  attendanceByDay,
  crmSettings,
  deleteAttachment,
  findAttachments,
  findAttendance,
  findProjects,
  findSiteLogs,
  knownWorkers,
  writeAttendance,
  writeSiteLog,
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
const dayParam = new ZodValidationPipe(siteDaySchema);

const photo = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.enum(["image/jpeg", "image/png"]),
  bytes: z.number().int(),
  uploadedAt: z.iso.datetime(),
});
const dayView = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  date: z.iso.date(),
  /** The workspace's own day today; a day to come cannot be written. */
  today: z.iso.date(),
  currency: z.string().length(3),
  /** The day's log; null while nobody has written it. */
  log: z
    .object({
      workDone: z.string(),
      problems: z.string().nullable(),
      planNext: z.string().nullable(),
      writtenBy: z.string().nullable(),
      updatedAt: z.iso.datetime(),
      photos: z.array(photo),
    })
    .nullable(),
  attendance: z.array(
    z.object({
      name: z.string(),
      trade: z.string().nullable(),
      status: z.enum(ATTENDANCE_STATUSES),
      /** In major units; only for those who write the sheet. */
      dailyRate: z.string().nullable(),
      note: z.string().nullable(),
    }),
  ),
  /** Workers of the last weeks who are not on this day's sheet yet, as they were last listed. */
  known: z.array(
    z.object({ name: z.string(), trade: z.string().nullable(), dailyRate: z.string().nullable() }),
  ),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(["write"])),
});
type DayView = z.infer<typeof dayView>;
const dayList = z.object({
  today: z.iso.date(),
  /** The days something was written for, newest first. */
  days: z.array(
    z.object({
      date: z.iso.date(),
      /** The start of what was done, and how many photos the day has; null without a log. */
      log: z.object({ workDone: z.string(), photos: z.number().int() }).nullable(),
      attendance: z
        .object({ present: z.number().int(), halfDay: z.number().int(), absent: z.number().int() })
        .nullable(),
    }),
  ),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * Work on site (PRD M13, Phase 5 S8): the daily site log with its photos, and attendance. Everything is by
 * project and day: a day's log is written or written over (the later one wins, the audit log keeps both), its
 * photos are added one by one under an id the sender chooses, and the day's attendance sheet is replaced as a
 * whole. Sending the same thing twice therefore changes nothing, which is what a phone that was without a signal
 * relies on (P5-Q14). Those on the project read; `site.write` writes. A daily rate is only noted and shown to
 * those who write the sheet; nothing is paid or worked out from it (P5-Q12). Every mutation is audited.
 */
@ApiTags("site")
@Controller("projects/:id/site-days")
export class SiteController {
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
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string): Promise<{ id: string; name: string }> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound("Project");
    return { id: project.id, name: project.name };
  }

  private async workspace(tx: TenantTx): Promise<{ today: string; currency: string }> {
    const v = this.viewer();
    const { timezone } = await crmSettings(tx, v.tenantId);
    const tenant = await tx.tenants.findUnique({
      where: { id: v.tenantId },
      select: { base_currency: true },
    });
    return {
      today: new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date()),
      currency: (tenant?.base_currency ?? "").trim(),
    };
  }

  /** A day that has come: what is on site is written on the day or after it, never before. */
  private async past(tx: TenantTx, date: string): Promise<void> {
    if (date > (await this.workspace(tx)).today)
      throw new ConflictException({ code: "day_in_future", message: "That day has not come yet" });
  }

  private async view(tx: TenantTx, project: { id: string; name: string }, date: string): Promise<DayView> {
    const v = this.viewer();
    const { today, currency } = await this.workspace(tx);
    const [log] = await findSiteLogs(tx, { projectId: project.id, date });
    const photos = log ? await findAttachments(tx, { kind: "site_photo", entityId: log.id }) : [];
    const sheet = await findAttendance(tx, { projectId: project.id, date });
    const listed = new Set(sheet.map((w) => w.name.trim().toLowerCase()));
    const rate = (minor: number | null, of: string | null): string | null =>
      !v.canWrite || minor === null ? null : moneyToFixed(money(BigInt(minor), of ?? currency));
    return {
      project,
      date,
      today,
      currency,
      log: log
        ? {
            workDone: log.workDone,
            problems: log.problems,
            planNext: log.planNext,
            writtenBy: log.writtenBy,
            updatedAt: log.updatedAt.toISOString(),
            photos: photos.map((f) => ({
              id: f.id,
              fileName: f.fileName,
              contentType: f.contentType as "image/jpeg" | "image/png",
              bytes: f.bytes,
              uploadedAt: f.createdAt.toISOString(),
            })),
          }
        : null,
      attendance: sheet.map((w) => ({
        name: w.name,
        trade: w.trade,
        status: w.status,
        dailyRate: rate(w.dailyRateMinor, w.currency),
        note: w.note,
      })),
      known: v.canWrite
        ? (await knownWorkers(tx, { projectId: project.id, before: date }))
            .filter((w) => !listed.has(w.name.trim().toLowerCase()))
            .map((w) => ({ name: w.name, trade: w.trade, dailyRate: rate(w.dailyRateMinor, currency) }))
        : [],
      actions: v.canWrite && date <= today ? ["write"] : [],
    };
  }

  @RequirePermissions("site.read")
  @Get()
  @ApiZodResponse(200, dayList)
  async days(@Param("id", idParam) id: string): Promise<z.infer<typeof dayList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const logs = await findSiteLogs(tx, { projectId: id });
      const sheets = await attendanceByDay(tx, { projectId: id });
      const dates = [...new Set([...logs.map((l) => l.logDate), ...sheets.map((s) => s.date)])]
        .sort()
        .reverse();
      return {
        today: (await this.workspace(tx)).today,
        days: dates.map((date) => {
          const log = logs.find((l) => l.logDate === date);
          const sheet = sheets.find((s) => s.date === date);
          return {
            date,
            log: log ? { workDone: log.workDone.slice(0, 200), photos: log.photos } : null,
            attendance: sheet
              ? { present: sheet.present, halfDay: sheet.halfDay, absent: sheet.absent }
              : null,
          };
        }),
      };
    });
  }

  @RequirePermissions("site.read")
  @Get(":date")
  @ApiZodResponse(200, dayView)
  async day(@Param("id", idParam) id: string, @Param("date", dayParam) date: string): Promise<DayView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.project(tx, id), date));
  }

  /** Writes the day's log, or writes over it. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_log", captureResult: true })
  @Put(":date/log")
  @ApiZodBody(siteLogSchema)
  @ApiZodResponse(200, dayView)
  async writeLog(
    @Param("id", idParam) id: string,
    @Param("date", dayParam) date: string,
    @ZodBody(siteLogSchema) body: SiteLogInput,
  ): Promise<DayView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      await this.past(tx, date);
      await writeSiteLog(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        date,
        workDone: body.workDone,
        problems: body.problems ?? null,
        planNext: body.planNext ?? null,
      });
      return this.view(tx, project, date);
    });
  }

  /** Replaces the day's attendance sheet as a whole. An empty sheet takes it away. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_attendance", captureResult: true })
  @Put(":date/attendance")
  @ApiZodBody(attendanceSchema)
  @ApiZodResponse(200, dayView)
  async writeSheet(
    @Param("id", idParam) id: string,
    @Param("date", dayParam) date: string,
    @ZodBody(attendanceSchema) body: AttendanceInput,
  ): Promise<DayView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      await this.past(tx, date);
      const { currency } = await this.workspace(tx);
      await writeAttendance(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        date,
        workers: body.workers.map((w) => {
          // The rate is only noted: written into minor units by the engine, never multiplied or added up.
          const rate = w.dailyRate == null ? null : Number(moneyFromDecimal(w.dailyRate, currency).minor);
          return {
            name: w.name,
            trade: w.trade ?? null,
            status: w.status,
            dailyRateMinor: rate,
            currency: rate === null ? null : currency,
            note: w.note ?? null,
          };
        }),
      });
      return this.view(tx, project, date);
    });
  }

  /**
   * Adds a photo to the day's log: a JPEG or a PNG as the body of the request, its name in the `X-File-Name`
   * header (percent-encoded). The sender chooses the photo's id; sending the same photo again changes nothing.
   */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_photo" })
  @Post(":date/photos/:photoId")
  @HttpCode(200)
  @ApiZodResponse(200, dayView)
  async addPhoto(
    @Param("id", idParam) id: string,
    @Param("date", dayParam) date: string,
    @Param("photoId", idParam) photoId: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
  ): Promise<DayView> {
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
        message: `A day's log carries at most ${String(SITE_PHOTOS_MAX)} photos`,
      });
    const before = await this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const [log] = await findSiteLogs(tx, { projectId: id, date });
      if (!log) throw new ConflictException({ code: "no_log", message: "Write the day's log first" });
      const photos = await findAttachments(tx, { kind: "site_photo", entityId: log.id });
      // The same photo sent again (a phone that did not hear the answer): nothing to do.
      if (photos.some((f) => f.id === photoId)) return { log, done: await this.view(tx, project, date) };
      if (photos.length >= SITE_PHOTOS_MAX) throw tooMany();
      return { log, done: null };
    });
    if (before.done) return before.done;
    const key = attachmentKey(v.tenantId, "site_photo", before.log.id, photoId, type);
    // The file first, then the row that points at it: a row never points at nothing.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The photo cannot be kept right now. Please try again in a moment.",
      });
    });
    try {
      return await this.tdb.run(async (tx) => {
        const project = await this.project(tx, id);
        const added = await addAttachment(tx, {
          id: photoId,
          tenantId: v.tenantId,
          userId: v.userId,
          kind: "site_photo",
          entityId: before.log.id,
          fileName: safeFileName(typed, type),
          contentType: type,
          bytes: body.length,
          sha256: createHash("sha256").update(body).digest("hex"),
          objectKey: key,
          max: SITE_PHOTOS_MAX,
        });
        if (!added) throw tooMany();
        return this.view(tx, project, date);
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  /** A photo as it was added, checked against the checksum that was recorded then. */
  @RequirePermissions("site.read")
  @Get(":date/photos/:photoId/file")
  @ApiProduces("image/jpeg", "image/png")
  @ApiResponse({ status: 200, description: "The photo" })
  async photoFile(
    @Param("id", idParam) id: string,
    @Param("date", dayParam) date: string,
    @Param("photoId", idParam) photoId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const [log] = await findSiteLogs(tx, { projectId: id, date });
      const [file] = log
        ? await findAttachments(tx, { kind: "site_photo", entityId: log.id, id: photoId })
        : [];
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
  @AuditEntity({ type: "site_photo" })
  @Delete(":date/photos/:photoId")
  @HttpCode(200)
  @ApiZodResponse(200, dayView)
  async removePhoto(
    @Param("id", idParam) id: string,
    @Param("date", dayParam) date: string,
    @Param("photoId", idParam) photoId: string,
  ): Promise<DayView> {
    const { view, stale } = await this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const [log] = await findSiteLogs(tx, { projectId: id, date });
      const stale = log
        ? await deleteAttachment(tx, { kind: "site_photo", entityId: log.id, id: photoId })
        : null;
      if (!stale) throw notFound("Photo");
      return { view: await this.view(tx, project, date), stale };
    });
    await this.storage.delete(stale).catch(() => undefined);
    return view;
  }
}
