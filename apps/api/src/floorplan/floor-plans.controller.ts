import { createHash, randomUUID } from "node:crypto";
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
import { INTAKE_ROOM_SOURCES, safeFileName, sniffUploadType } from "@designos/config";
import {
  addAttachment,
  attachmentKey,
  countDesignsOnPlan,
  createFloorPlan,
  deleteAttachment,
  deleteFloorPlan,
  deletePlanReadings,
  findPlanIntakeOfLead,
  findPlanReadings,
  findAttachments,
  findFloorPlans,
  findProjects,
  FLOOR_PLAN_SOURCES,
  FLOOR_PLAN_STATUSES,
  saveFloorPlan,
  setFloorPlanVerified,
  type FloorPlanRow,
  type FloorPlanWrite,
  type TenantTx,
} from "@designos/db";
import {
  areaIn,
  checkReading,
  FLOOR_PLAN_SCHEMA_VERSION,
  FloorPlanError,
  LENGTH_UNITS,
  levelAreaUm2,
  mm2Text,
  mmText,
  parsePlanReading,
  planFromRoomList,
  readFloorPlan,
  readRoomList,
  roomAreaUm2,
  ROOM_TYPES,
  um2OfMm2Text,
  type FloorPlan,
  type LengthUnit,
} from "@designos/floorplan";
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

/** A plan that is traced starts at this scale, until one known length says the true one: a pixel is a centimetre. */
const PROVISIONAL_UM_PER_PIXEL = 10_000;

const idParam = new ZodValidationPipe(z.uuid());

/** How many rooms a typed list takes. */
const ROOM_LIST_MAX = 60;
const text = (max: number) => z.string().trim().min(1).max(max);
const roomRow = z
  .object({
    name: z.string().max(200).default(""),
    type: z.string().max(40).default("other"),
    width: z.string().max(60).default(""),
    length: z.string().max(60).default(""),
  })
  .strict();
/** A new plan: its name and a typed list of rooms. Without rooms it starts blank, to be drawn. */
export const createFloorPlanSchema = z
  .object({
    name: text(120),
    rooms: z.array(roomRow).max(ROOM_LIST_MAX).default([]),
    /**
     * A new plan only: the list began as what the project's client gave on the public plan page. Bare numbers
     * are then read in the unit theirs were read in, and the plan they sent goes with the plan as its picture.
     */
    fromVisit: z.boolean().default(false),
  })
  .strict();
/** A plan written again as a whole: its name and its document, in the shape of the floor plan schema. */
export const saveFloorPlanSchema = z.object({ name: text(120), data: z.unknown() }).strict();

const AREA_UNITS = ["sqft", "sqm"] as const;
const summary = z.object({
  id: z.uuid(),
  name: z.string(),
  sourceKind: z.enum(FLOOR_PLAN_SOURCES),
  status: z.enum(FLOOR_PLAN_STATUSES),
  roomCount: z.number().int(),
  /** The rooms added up, in the workspace's unit of area, with two decimals. */
  area: z.string(),
  updatedAt: z.iso.datetime(),
});
const list = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  areaUnit: z.enum(AREA_UNITS),
  /** The unit a bare number in the room list is read in. */
  lengthUnit: z.enum(LENGTH_UNITS),
  roomTypes: z.array(z.string()),
  canWrite: z.boolean(),
  items: z.array(summary),
  /**
   * What the project's client gave on the public plan page, if the project began as such a lead: the rooms as
   * they settled them, to start a plan from. Only for someone who may write plans.
   */
  visit: z
    .object({
      rows: z.array(z.object({ name: z.string(), type: z.string(), width: z.string(), length: z.string() })),
      from: z.enum(INTAKE_ROOM_SOURCES).nullable(),
      /** The unit their bare numbers were read in. */
      bareUnit: z.enum(LENGTH_UNITS),
      picture: z.boolean(),
    })
    .nullable(),
});
const planView = summary.extend({
  project: z.object({ id: z.uuid(), name: z.string() }),
  areaUnit: z.enum(AREA_UNITS),
  lengthUnit: z.enum(LENGTH_UNITS),
  roomTypes: z.array(z.string()),
  verifiedBy: z.string().nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  rooms: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      type: z.string(),
      area: z.string(),
      /** The size as it was typed or as the drawing states it. */
      stated: z.string().nullable(),
    }),
  ),
  /** The picture the plan is traced over, if one was added. */
  picture: z.object({ id: z.uuid(), fileName: z.string() }).nullable(),
  /** The plan itself, in the shape of `packages/floorplan/schema/floorplan.schema.json`. */
  data: z.unknown(),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(["edit", "edit_rooms", "picture", "verify", "unverify", "delete"])),
});
type PlanView = z.infer<typeof planView>;

const notFound = (what = "Floor plan"): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * A project's floor plans (PRD M3; Phase 3 S3). A plan is started from a typed list of rooms, each with its
 * size as plans write it, or blank, to be drawn. It is kept as one document in the shape of
 * `packages/floorplan` (ADR-0005) and checked against that schema on every write; areas are worked out from the
 * rooms' outlines, exactly, never typed and never estimated. A plan is a draft until someone who may
 * (`plans.verify`) says a person has checked it; changing it makes it a draft again. Whoever sees the project
 * sees its plans. Every mutation is audited. No AI is involved here.
 */
@ApiTags("floor-plans")
@Controller()
export class FloorPlansController {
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
      canWrite: has("plans.write"),
      canVerify: has("plans.verify"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string) {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound("Project");
    return project;
  }

  /** The workspace's own units: areas are shown in one, bare numbers in a room list are read in the other. */
  private async units(tx: TenantTx): Promise<{ areaUnit: "sqft" | "sqm"; lengthUnit: LengthUnit }> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { area_unit: true, length_unit: true },
    });
    return {
      areaUnit: tenant?.area_unit === "sqm" ? "sqm" : "sqft",
      lengthUnit: LENGTH_UNITS.find((unit) => unit === tenant?.length_unit) ?? "mm",
    };
  }

  /**
   * What the client of a project gave on the public plan page, if the project began as a lead from there: their
   * rooms, the unit their bare numbers were read in (the one their drawing showed, if it was read), and where
   * the plan they sent is kept (the part they chose to keep, as our server worked on it).
   */
  private async visitOf(tx: TenantTx, sourceLeadId: string | null) {
    const visit = sourceLeadId ? await findPlanIntakeOfLead(tx, sourceLeadId) : null;
    if (!visit?.rooms || visit.rooms.length === 0) return null;
    const [reading] = visit.readingId ? await findPlanReadings(tx, { id: visit.readingId }) : [];
    const read = reading?.status === "read" ? parsePlanReading(reading.rooms) : null;
    const workspace = (await this.units(tx)).lengthUnit;
    return {
      rows: visit.rooms,
      from: visit.roomsFrom,
      bareUnit: read ? checkReading(read, workspace).bareUnit : workspace,
      pictureKey: reading?.preparedKey ?? null,
    };
  }

  /** A plan with its project, if the caller can see that project. */
  private async plan(tx: TenantTx, id: string): Promise<{ row: FloorPlanRow; data: FloorPlan }> {
    const [row] = await findFloorPlans(tx, { id });
    if (!row) throw notFound();
    await this.project(tx, row.projectId).catch(() => {
      throw notFound();
    });
    return { row, data: readFloorPlan(row.data) };
  }

  /** What is kept with a document: its rooms as rows and their areas, worked out from the outlines. */
  private written(name: string, data: FloorPlan): FloorPlanWrite {
    const rooms = data.levels.flatMap((level) => level.rooms);
    return {
      name,
      sourceKind: data.source.kind,
      status: data.verification.status,
      schemaVersion: FLOOR_PLAN_SCHEMA_VERSION,
      data,
      areaMm2: mm2Text(data.levels.reduce((sum, level) => sum + levelAreaUm2(level), 0n)),
      rooms: rooms.map((room) => ({
        key: room.id,
        name: room.name,
        type: room.type,
        areaMm2: mm2Text(roomAreaUm2(room)),
        statedText: room.statedDimensions?.text ?? null,
        statedWidthMm:
          room.statedDimensions?.widthUm === undefined ? null : mmText(room.statedDimensions.widthUm),
        statedLengthMm:
          room.statedDimensions?.heightUm === undefined ? null : mmText(room.statedDimensions.heightUm),
      })),
    };
  }

  private summary(row: FloorPlanRow, areaUnit: "sqft" | "sqm"): z.infer<typeof summary> {
    return {
      id: row.id,
      name: row.name,
      sourceKind: row.sourceKind,
      status: row.status,
      roomCount: row.roomCount,
      area: areaIn(um2OfMm2Text(row.areaMm2), areaUnit),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async view(tx: TenantTx, id: string): Promise<PlanView> {
    const v = this.viewer();
    const { row, data } = await this.plan(tx, id);
    const project = await this.project(tx, row.projectId);
    const units = await this.units(tx);
    const actions: PlanView["actions"] = [];
    if (v.canWrite) {
      actions.push("edit");
      if (row.sourceKind === "form") actions.push("edit_rooms");
      actions.push("picture", "delete");
    }
    const [picture] = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
    if (v.canVerify) actions.push(row.status === "verified" ? "unverify" : "verify");
    return {
      ...this.summary(row, units.areaUnit),
      project: { id: project.id, name: project.name },
      ...units,
      roomTypes: [...ROOM_TYPES],
      verifiedBy: row.verifiedByName,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      rooms: row.rooms.map((room) => ({
        key: room.key,
        name: room.name,
        type: room.type,
        area: areaIn(um2OfMm2Text(room.areaMm2), units.areaUnit),
        stated: room.statedText,
      })),
      picture: picture ? { id: picture.id, fileName: picture.fileName } : null,
      data,
      actions,
    };
  }

  /** A typed room list as a plan's document, or what is wrong with the list. */
  private fromRooms(
    id: string,
    rows: z.infer<typeof createFloorPlanSchema>["rooms"],
    lengthUnit: LengthUnit,
  ): FloorPlan {
    const { entries, problems } = readRoomList(rows, lengthUnit);
    if (problems.length > 0)
      throw new BadRequestException({
        code: "room_list_invalid",
        message: `Room ${String((problems[0]?.index ?? 0) + 1)}: ${problems[0]?.field ?? ""} ${problems[0]?.code ?? ""}`,
        details: problems,
      });
    if (entries.length === 0)
      return {
        schemaVersion: 1,
        id,
        units: "um",
        source: { kind: "manual" },
        scale: { status: "uncalibrated" },
        levels: [{ walls: [], rooms: [], openings: [], fixtures: [] }],
        verification: { status: "draft" },
      };
    return planFromRoomList(entries, { id });
  }

  @RequirePermissions("plans.read")
  @Get("projects/:id/floor-plans")
  @ApiZodResponse(200, list)
  async list(@Param("id", idParam) id: string): Promise<z.infer<typeof list>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const units = await this.units(tx);
      const rows = await findFloorPlans(tx, { projectId: id });
      const visit = v.canWrite ? await this.visitOf(tx, project.sourceLeadId) : null;
      return {
        project: { id: project.id, name: project.name },
        ...units,
        roomTypes: [...ROOM_TYPES],
        canWrite: v.canWrite,
        items: rows.map((row) => this.summary(row, units.areaUnit)),
        visit: visit
          ? {
              rows: visit.rows,
              from: visit.from,
              bareUnit: visit.bareUnit,
              picture: visit.pictureKey !== null,
            }
          : null,
      };
    });
  }

  /**
   * Starts a plan from a typed list of rooms; without rooms, a blank one to draw on. With `fromVisit`, the list
   * began as what the project's client gave on the public plan page: the person has checked and corrected it,
   * bare numbers are read in the unit the client's were, and the plan the client sent is kept with the new plan
   * as its picture (a copy: the visit keeps its own).
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Post("projects/:id/floor-plans")
  @ApiZodBody(createFloorPlanSchema)
  @ApiZodResponse(201, planView, "Created")
  async create(
    @Param("id", idParam) id: string,
    @ZodBody(createFloorPlanSchema) body: z.infer<typeof createFloorPlanSchema>,
  ): Promise<PlanView> {
    const v = this.viewer();
    const planId = randomUUID();
    const visit = body.fromVisit
      ? await this.tdb.run(async (tx) => this.visitOf(tx, (await this.project(tx, id)).sourceLeadId))
      : null;
    if (body.fromVisit && !visit)
      throw new ConflictException({
        code: "no_visit",
        message: "This project's client gave no rooms on the plan page",
      });
    // The client's plan, copied before the plan is written: a row never points at nothing. If the store cannot
    // be read just now, the plan is still made, without its picture.
    const sent = visit?.pictureKey ? await this.storage.get(visit.pictureKey).catch(() => null) : null;
    const pictureId = randomUUID();
    const key = attachmentKey(v.tenantId, "floor_plan_source", planId, pictureId, "image/png");
    const copied = sent
      ? await this.storage.put(key, sent.body, "image/png").then(
          () => true,
          () => false,
        )
      : false;
    try {
      return await this.tdb.run(async (tx) => {
        await this.project(tx, id);
        const data = this.fromRooms(planId, body.rooms, visit?.bareUnit ?? (await this.units(tx)).lengthUnit);
        await createFloorPlan(tx, {
          tenantId: v.tenantId,
          userId: v.userId,
          projectId: id,
          id: planId,
          plan: this.written(body.name, data),
        });
        if (sent && copied)
          await addAttachment(tx, {
            id: pictureId,
            tenantId: v.tenantId,
            userId: v.userId,
            kind: "floor_plan_source",
            entityId: planId,
            fileName: safeFileName("plan-page", "image/png"),
            contentType: "image/png",
            bytes: sent.body.length,
            sha256: createHash("sha256").update(sent.body).digest("hex"),
            objectKey: key,
            max: 1,
          });
        return this.view(tx, planId);
      });
    } catch (err) {
      if (copied) await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  @RequirePermissions("plans.read")
  @Get("floor-plans/:id")
  @ApiZodResponse(200, planView)
  async get(@Param("id", idParam) id: string): Promise<PlanView> {
    return this.tdb.run((tx) => this.view(tx, id));
  }

  /**
   * Writes the plan again as a whole (what the editor saves). The document must be a plan the schema takes and
   * that can be drawn, and must be this plan's own. A plan that was verified is a draft again: what was checked
   * is no longer what is there.
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Put("floor-plans/:id")
  @ApiZodBody(saveFloorPlanSchema)
  @ApiZodResponse(200, planView)
  async save(
    @Param("id", idParam) id: string,
    @ZodBody(saveFloorPlanSchema) body: z.infer<typeof saveFloorPlanSchema>,
  ): Promise<PlanView> {
    const v = this.viewer();
    let data: FloorPlan;
    try {
      data = readFloorPlan(body.data);
    } catch (err) {
      if (!(err instanceof FloorPlanError)) throw err;
      throw new BadRequestException({
        code: `plan_${err.code}`,
        message: err.message,
        details: err.problems,
      });
    }
    if (data.id !== id)
      throw new ConflictException({ code: "plan_other_id", message: "This document is another plan's" });
    return this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      await saveFloorPlan(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        plan: this.written(body.name, { ...data, verification: { status: "draft" } }),
      });
      return this.view(tx, id);
    });
  }

  /** Types the room list of a plan again. Only a plan that came from a list, and was not drawn on since. */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Put("floor-plans/:id/rooms")
  @ApiZodBody(createFloorPlanSchema)
  @ApiZodResponse(200, planView)
  async saveRooms(
    @Param("id", idParam) id: string,
    @ZodBody(createFloorPlanSchema) body: z.infer<typeof createFloorPlanSchema>,
  ): Promise<PlanView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row } = await this.plan(tx, id);
      if (row.sourceKind !== "form")
        throw new ConflictException({
          code: "plan_not_from_list",
          message: "This plan was drawn, not typed as a list: change it in the editor",
        });
      const data = this.fromRooms(id, body.rooms, (await this.units(tx)).lengthUnit);
      if (data.source.kind !== "form")
        throw new BadRequestException({
          code: "room_list_empty",
          message: "A room list has at least one room",
        });
      await saveFloorPlan(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        plan: this.written(body.name, data),
      });
      return this.view(tx, id);
    });
  }

  /**
   * Makes the plan from the rooms AI read off its picture, as the person corrected them (Phase 3 S13). The list
   * is checked like any typed list. The plan is then one whose rooms came from AI and that nobody has checked
   * against the drawing yet: it says so (`ai_unverified`) until someone who may verifies it, and until then it
   * feeds no estimate. Its rooms stand side by side, as for any typed list; the picture stays with it.
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Put("floor-plans/:id/read-rooms")
  @ApiZodBody(createFloorPlanSchema)
  @ApiZodResponse(200, planView)
  async saveReadRooms(
    @Param("id", idParam) id: string,
    @ZodBody(createFloorPlanSchema) body: z.infer<typeof createFloorPlanSchema>,
  ): Promise<PlanView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row } = await this.plan(tx, id);
      const [reading] = await findPlanReadings(tx, { floorPlanId: id });
      const read = reading?.status === "read" ? parsePlanReading(reading.rooms) : null;
      if (!read)
        throw new ConflictException({
          code: "no_reading",
          message: "Nothing was read from this plan's picture",
        });
      if (row.roomCount > 0 && row.sourceKind !== "form")
        throw new ConflictException({
          code: "plan_has_rooms",
          message: "Rooms are drawn on this plan already: change them in the editor",
        });
      if ((await countDesignsOnPlan(tx, id)) > 0)
        throw new ConflictException({
          code: "plan_in_use",
          message: "A design stands on this plan: its rooms cannot be replaced",
        });
      // Bare numbers are read in the unit the drawing showed, if it showed one.
      const { bareUnit } = checkReading(read, (await this.units(tx)).lengthUnit);
      const data = this.fromRooms(id, body.rooms, bareUnit);
      if (data.source.kind !== "form")
        throw new BadRequestException({
          code: "room_list_empty",
          message: "A room list has at least one room",
        });
      await saveFloorPlan(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        plan: this.written(body.name, { ...data, verification: { status: "ai_unverified" } }),
      });
      return this.view(tx, id);
    });
  }

  /** Says that a person has checked the plan against the drawing. A plan without rooms has nothing to check. */
  @RequirePermissions("plans.verify")
  @AuditEntity({ type: "floor_plan" })
  @Post("floor-plans/:id/verify")
  @HttpCode(200)
  @ApiZodResponse(200, planView)
  async verify(@Param("id", idParam) id: string): Promise<PlanView> {
    return this.setVerified(id, true);
  }

  @RequirePermissions("plans.verify")
  @AuditEntity({ type: "floor_plan" })
  @Post("floor-plans/:id/unverify")
  @HttpCode(200)
  @ApiZodResponse(200, planView)
  async unverify(@Param("id", idParam) id: string): Promise<PlanView> {
    return this.setVerified(id, false);
  }

  private async setVerified(id: string, verified: boolean): Promise<PlanView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row, data } = await this.plan(tx, id);
      if (verified && row.roomCount === 0)
        throw new ConflictException({
          code: "plan_empty",
          message: "A plan without rooms has nothing to check",
        });
      const verification: FloorPlan["verification"] =
        verified && v.userId
          ? { status: "verified", verifiedBy: v.userId, verifiedAt: new Date().toISOString() }
          : { status: verified ? "verified" : "draft" };
      await setFloorPlanVerified(tx, { id, userId: v.userId, verified, data: { ...data, verification } });
      return this.view(tx, id);
    });
  }

  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Delete("floor-plans/:id")
  @HttpCode(204)
  @ApiResponse({ status: 204, description: "Removed" })
  async remove(@Param("id", idParam) id: string): Promise<void> {
    const stale = await this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      if ((await countDesignsOnPlan(tx, id)) > 0)
        throw new ConflictException({
          code: "plan_in_use",
          message: "A design stands on this plan: it cannot be removed",
        });
      // The plan's picture goes with it: nothing is left behind in the object store.
      const files = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
      const keys: string[] = [];
      for (const file of files) {
        const key = await deleteAttachment(tx, { kind: "floor_plan_source", entityId: id, id: file.id });
        if (key) keys.push(key);
      }
      // So do the copies made of it for reading (the rows go with the plan).
      keys.push(...(await deletePlanReadings(tx, { floorPlanId: id })));
      if (!(await deleteFloorPlan(tx, id))) throw notFound();
      return keys;
    });
    for (const key of stale) await this.storage.delete(key).catch(() => undefined);
  }

  /**
   * Puts the drawing as it was received under the plan, to trace over: a JPEG or a PNG as the body of the
   * request, its name in the `X-File-Name` header (percent-encoded). A plan has one picture; a new one takes the
   * place of the old. The plan is from then on one made from a picture, at a provisional scale until a known
   * length says the true one, and it is a draft again.
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Post("floor-plans/:id/picture/:pictureId")
  @HttpCode(200)
  @ApiZodResponse(200, planView)
  async addPicture(
    @Param("id", idParam) id: string,
    @Param("pictureId", idParam) pictureId: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
  ): Promise<PlanView> {
    const v = this.viewer();
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the picture as the body of the request",
      });
    const type = sniffUploadType(body);
    if (type !== "image/jpeg" && type !== "image/png")
      throw new BadRequestException({ code: "file_kind", message: "The picture is a JPEG or a PNG" });
    let typed = "";
    try {
      typed = decodeURIComponent(rawName ?? "");
    } catch {
      typed = "";
    }
    const sha256 = createHash("sha256").update(body).digest("hex");
    const before = await this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      const files = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
      // The same picture sent again: nothing to do.
      return files.some((f) => f.id === pictureId) ? await this.view(tx, id) : null;
    });
    if (before) return before;
    const key = attachmentKey(v.tenantId, "floor_plan_source", id, pictureId, type);
    // The file first, then the row that points at it: a row never points at nothing.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be kept right now. Please try again in a moment.",
      });
    });
    try {
      const { view, stale } = await this.tdb.run(async (tx) => {
        const { row, data } = await this.plan(tx, id);
        const stale: string[] = [];
        for (const old of await findAttachments(tx, { kind: "floor_plan_source", entityId: id })) {
          const gone = await deleteAttachment(tx, { kind: "floor_plan_source", entityId: id, id: old.id });
          if (gone) stale.push(gone);
        }
        // A reading was of the old picture: it and its copies go with it.
        stale.push(...(await deletePlanReadings(tx, { floorPlanId: id })));
        await addAttachment(tx, {
          id: pictureId,
          tenantId: v.tenantId,
          userId: v.userId,
          kind: "floor_plan_source",
          entityId: id,
          fileName: safeFileName(typed, type),
          contentType: type,
          bytes: body.length,
          sha256,
          objectKey: key,
          max: 1,
        });
        const traced: FloorPlan = {
          ...data,
          source: { kind: "image", assetId: pictureId, sha256 },
          scale:
            data.scale.umPerPixel === undefined
              ? { status: "uncalibrated", umPerPixel: PROVISIONAL_UM_PER_PIXEL }
              : data.scale,
          verification: { status: "draft" },
        };
        await saveFloorPlan(tx, {
          tenantId: v.tenantId,
          userId: v.userId,
          id,
          plan: this.written(row.name, traced),
        });
        return { view: await this.view(tx, id), stale };
      });
      for (const old of stale) await this.storage.delete(old).catch(() => undefined);
      return view;
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  /** The plan's picture as it was added, checked against the checksum that was recorded then. */
  @RequirePermissions("plans.read")
  @Get("floor-plans/:id/picture/file")
  @ApiProduces("image/jpeg", "image/png")
  @ApiResponse({ status: 200, description: "The picture" })
  async pictureFile(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      const [file] = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
      if (!file) throw notFound("Picture");
      return file;
    });
    const file = await this.storage.get(found.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== found.sha256)
      throw new ConflictException({
        code: "file_damaged",
        message: "The stored picture is missing or has changed",
      });
    res.setHeader("Content-Type", found.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** Takes the picture away. What was traced over it stays; the plan is then one that is drawn. */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "floor_plan" })
  @Delete("floor-plans/:id/picture")
  @HttpCode(200)
  @ApiZodResponse(200, planView)
  async removePicture(@Param("id", idParam) id: string): Promise<PlanView> {
    const v = this.viewer();
    const { view, stale } = await this.tdb.run(async (tx) => {
      const { row, data } = await this.plan(tx, id);
      const [file] = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
      if (!file) throw notFound("Picture");
      const stale = [
        await deleteAttachment(tx, { kind: "floor_plan_source", entityId: id, id: file.id }),
        // A reading was of this picture: it and its copies go with it.
        ...(await deletePlanReadings(tx, { floorPlanId: id })),
      ].filter((key): key is string => typeof key === "string");
      const drawn: FloorPlan = {
        ...data,
        source: { kind: "manual" },
        // Without a picture there are no pixels to speak of.
        scale: { status: data.scale.status },
        verification: { status: "draft" },
      };
      await saveFloorPlan(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        plan: this.written(row.name, drawn),
      });
      return { view: await this.view(tx, id), stale };
    });
    for (const key of stale) await this.storage.delete(key).catch(() => undefined);
    return view;
  }
}
