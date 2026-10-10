import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from "@nestjs/common";
import { ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  createFloorPlan,
  deleteFloorPlan,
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
  FLOOR_PLAN_SCHEMA_VERSION,
  FloorPlanError,
  LENGTH_UNITS,
  levelAreaUm2,
  mm2Text,
  mmText,
  planFromRoomList,
  readFloorPlan,
  readRoomList,
  roomAreaUm2,
  ROOM_TYPES,
  um2OfMm2Text,
  type FloorPlan,
  type LengthUnit,
} from "@designos/floorplan";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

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
  .object({ name: text(120), rooms: z.array(roomRow).max(ROOM_LIST_MAX).default([]) })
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
  /** The plan itself, in the shape of `packages/floorplan/schema/floorplan.schema.json`. */
  data: z.unknown(),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(["edit", "edit_rooms", "verify", "unverify", "delete"])),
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
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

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
      actions.push("delete");
    }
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
      return {
        project: { id: project.id, name: project.name },
        ...units,
        roomTypes: [...ROOM_TYPES],
        canWrite: v.canWrite,
        items: rows.map((row) => this.summary(row, units.areaUnit)),
      };
    });
  }

  /** Starts a plan from a typed list of rooms; without rooms, a blank one to draw on. */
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
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const planId = randomUUID();
      const data = this.fromRooms(planId, body.rooms, (await this.units(tx)).lengthUnit);
      await createFloorPlan(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        id: planId,
        plan: this.written(body.name, data),
      });
      return this.view(tx, planId);
    });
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
    await this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      if (!(await deleteFloorPlan(tx, id))) throw notFound();
    });
  }
}
