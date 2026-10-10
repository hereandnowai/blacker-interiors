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
import { ApiTags } from "@nestjs/swagger";
import {
  INSPECTION_RESULTS,
  INSPECTION_STATUSES,
  inspectionAnswersSchema,
  inspectionTemplateSchema,
  SITE_ITEM_STATUSES,
  STARTER_INSPECTION_POINTS,
  startInspectionSchema,
  type InspectionAnswersInput,
  type InspectionTemplateInput,
  type StartInspectionInput,
} from "@designos/config";
import {
  answerInspection,
  crmSettings,
  deleteInspection,
  deleteInspectionTemplate,
  findInspections,
  findInspectionTemplates,
  findProjects,
  linkPointSnag,
  raiseSiteItem,
  saveInspectionTemplate,
  setInspectionStatus,
  startInspection,
  type InspectionRow,
  type TenantTx,
} from "@designos/db";
import { isLocale, loadMessages } from "@designos/i18n";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["answer", "done", "reopen", "delete"] as const;
const counts = z.object({
  pass: z.number().int(),
  fail: z.number().int(),
  na: z.number().int(),
  /** Not looked at yet. */
  open: z.number().int(),
});
const summary = z.object({
  id: z.uuid(),
  title: z.string(),
  inspectedOn: z.iso.date(),
  status: z.enum(INSPECTION_STATUSES),
  counts,
  startedBy: z.string().nullable(),
});
const inspectionView = summary.extend({
  project: z.object({ id: z.uuid(), name: z.string() }),
  notes: z.string().nullable(),
  doneBy: z.string().nullable(),
  doneAt: z.iso.datetime().nullable(),
  points: z.array(
    z.object({
      id: z.uuid(),
      point: z.string(),
      result: z.enum(INSPECTION_RESULTS).nullable(),
      note: z.string().nullable(),
      /** The snag this point became. */
      snag: z
        .object({ id: z.uuid(), number: z.number().int(), status: z.enum(SITE_ITEM_STATUSES) })
        .nullable(),
      /** It failed and has no snag yet, and the caller may raise one. */
      canRaiseSnag: z.boolean(),
    }),
  ),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type InspectionView = z.infer<typeof inspectionView>;
const inspectionList = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  today: z.iso.date(),
  items: z.array(summary),
  canStart: z.boolean(),
});
const templateList = z.object({
  items: z.array(
    z.object({
      /** A checklist's id, or "starter" for the one that comes with the program. */
      id: z.string(),
      /** Null for the starter, whose name and points the reader's language gives. */
      name: z.string().nullable(),
      pointCount: z.number().int(),
      points: z.array(z.string()),
    }),
  ),
  canManage: z.boolean(),
});
const made = z.object({ id: z.uuid() });

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const notOpen = (): ConflictException =>
  new ConflictException({ code: "inspection_done", message: "This inspection is done: open it again first" });

/**
 * Inspections (PRD M13, Phase 5 S8; P5-Q18). A checklist is kept as a template by whoever inspects
 * (`site.manage`). An inspection of a project is started from one by whoever is on site (`site.write`): each
 * point passes, fails or does not apply, with a note. A point that fails can become a snag, once, which is then
 * followed on the snag list. Whoever inspects says when it is done (every point has then been looked at) and can
 * open it again. The sender may choose a new inspection's id, and answers are kept per point, so that sending
 * the same thing twice changes nothing (P5-Q14). Every mutation is audited.
 */
@ApiTags("site")
@Controller()
export class InspectionsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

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

  private async inspection(
    tx: TenantTx,
    id: string,
  ): Promise<{ row: InspectionRow; project: { id: string; name: string } }> {
    const [row] = await findInspections(tx, { id });
    if (!row) throw notFound("Inspection");
    return { row, project: await this.project(tx, row.projectId, "Inspection") };
  }

  private async today(tx: TenantTx): Promise<string> {
    const { timezone } = await crmSettings(tx, this.viewer().tenantId);
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  }

  private toSummary(row: InspectionRow): z.infer<typeof summary> {
    return {
      id: row.id,
      title: row.title,
      inspectedOn: row.inspectedOn,
      status: row.status,
      counts: row.counts,
      startedBy: row.startedBy,
    };
  }

  private async view(tx: TenantTx, id: string): Promise<InspectionView> {
    const v = this.viewer();
    const { row, project } = await this.inspection(tx, id);
    const open = row.status === "open";
    const steps = new Set<(typeof STEPS)[number]>();
    if (v.canWrite && open) steps.add("answer");
    if (v.canManage) {
      if (open) {
        steps.add("done");
        if (!row.points.some((point) => point.snag !== null)) steps.add("delete");
      } else steps.add("reopen");
    }
    return {
      ...this.toSummary(row),
      project,
      notes: row.notes,
      doneBy: row.doneBy,
      doneAt: row.doneAt?.toISOString() ?? null,
      points: row.points.map((point) => ({
        id: point.id,
        point: point.point,
        result: point.result,
        note: point.note,
        snag: point.snag
          ? {
              id: point.snag.id,
              number: point.snag.seq,
              status: point.snag.status as (typeof SITE_ITEM_STATUSES)[number],
            }
          : null,
        canRaiseSnag: v.canWrite && point.result === "fail" && point.snag === null,
      })),
      actions: STEPS.filter((step) => steps.has(step)),
    };
  }

  /** The checklists an inspection can start from: the workspace's own, and the starter. */
  @RequirePermissions("site.read")
  @Get("inspection-templates")
  @ApiZodResponse(200, templateList)
  async templates(): Promise<z.infer<typeof templateList>> {
    const own = await this.tdb.run((tx) => findInspectionTemplates(tx));
    return {
      items: [
        ...own.map((t) => ({ id: t.id, name: t.name, pointCount: t.points.length, points: t.points })),
        { id: "starter", name: null, pointCount: STARTER_INSPECTION_POINTS.length, points: [] },
      ],
      canManage: this.viewer().canManage,
    };
  }

  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection_template" })
  @Post("inspection-templates")
  @ApiZodBody(inspectionTemplateSchema)
  @ApiZodResponse(201, made, "Created")
  async addTemplate(
    @ZodBody(inspectionTemplateSchema) body: InspectionTemplateInput,
  ): Promise<{ id: string }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const saved = await saveInspectionTemplate(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id: null,
        name: body.name,
        points: body.points,
      });
      if (!saved)
        throw new ConflictException({
          code: "template_name_taken",
          message: "There is a checklist of that name already",
        });
      return saved;
    });
  }

  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection_template" })
  @Put("inspection-templates/:id")
  @ApiZodBody(inspectionTemplateSchema)
  @ApiZodResponse(200, made)
  async saveTemplate(
    @Param("id", idParam) id: string,
    @ZodBody(inspectionTemplateSchema) body: InspectionTemplateInput,
  ): Promise<{ id: string }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const [there] = await findInspectionTemplates(tx, { id });
      if (!there) throw notFound("Checklist");
      const saved = await saveInspectionTemplate(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        name: body.name,
        points: body.points,
      });
      if (!saved)
        throw new ConflictException({
          code: "template_name_taken",
          message: "There is a checklist of that name already",
        });
      return saved;
    });
  }

  /** Removes a checklist. Inspections that were started from it keep their points. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection_template" })
  @Delete("inspection-templates/:id")
  @HttpCode(200)
  @ApiZodResponse(200, made)
  async removeTemplate(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      if (!(await deleteInspectionTemplate(tx, id))) throw notFound("Checklist");
      return { id };
    });
  }

  @RequirePermissions("site.read")
  @Get("projects/:id/inspections")
  @ApiZodResponse(200, inspectionList)
  async list(@Param("id", idParam) id: string): Promise<z.infer<typeof inspectionList>> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const rows = await findInspections(tx, { projectId: id });
      return {
        project,
        today: await this.today(tx),
        items: rows.map((row) => this.toSummary(row)),
        canStart: this.viewer().canWrite,
      };
    });
  }

  /** Starts an inspection from a checklist. With an id that was used before for the same project, nothing changes. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "inspection", captureResult: true })
  @Post("projects/:id/inspections")
  @HttpCode(200)
  @ApiZodBody(startInspectionSchema)
  @ApiZodResponse(200, inspectionView)
  async start(
    @Param("id", idParam) id: string,
    @ZodBody(startInspectionSchema) body: StartInspectionInput,
  ): Promise<InspectionView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const today = await this.today(tx);
      if (body.inspectedOn && body.inspectedOn > today)
        throw new ConflictException({ code: "day_in_future", message: "That day has not come yet" });
      let title: string;
      let points: readonly string[];
      if (body.templateId === "starter") {
        const tenant = await tx.tenants.findUnique({
          where: { id: v.tenantId },
          select: { default_locale: true },
        });
        const locale = body.locale ?? (isLocale(tenant?.default_locale) ? tenant.default_locale : "en");
        const words = loadMessages(locale).inspections;
        title = words.starterName;
        points = STARTER_INSPECTION_POINTS.map((key) => words.starter[key]);
      } else {
        const [template] = await findInspectionTemplates(tx, { id: body.templateId });
        if (!template)
          throw new BadRequestException({ code: "no_such_template", message: "There is no such checklist" });
        title = template.name;
        points = template.points;
      }
      const started = await startInspection(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        id: body.id ?? null,
        title,
        inspectedOn: body.inspectedOn ?? today,
        points,
      });
      if (!started)
        throw new ConflictException({ code: "id_taken", message: "That id belongs to something else" });
      return this.view(tx, started.id);
    });
  }

  @RequirePermissions("site.read")
  @Get("inspections/:inspectionId")
  @ApiZodResponse(200, inspectionView)
  async get(@Param("inspectionId", idParam) inspectionId: string): Promise<InspectionView> {
    return this.tdb.run((tx) => this.view(tx, inspectionId));
  }

  /** Keeps what was found at the points that are sent, and the notes; the other points stay as they are. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "inspection", captureResult: true })
  @Put("inspections/:inspectionId/answers")
  @ApiZodBody(inspectionAnswersSchema)
  @ApiZodResponse(200, inspectionView)
  async answer(
    @Param("inspectionId", idParam) inspectionId: string,
    @ZodBody(inspectionAnswersSchema) body: InspectionAnswersInput,
  ): Promise<InspectionView> {
    return this.tdb.run(async (tx) => {
      const { row } = await this.inspection(tx, inspectionId);
      if (row.status !== "open") throw notOpen();
      const known = new Set(row.points.map((point) => point.id));
      if (body.points.some((point) => !known.has(point.id)))
        throw new BadRequestException({ code: "no_such_point", message: "The inspection has no such point" });
      const kept = await answerInspection(tx, {
        id: inspectionId,
        notes: body.notes,
        points: body.points.map((point) => ({
          id: point.id,
          result: point.result,
          note: point.note ?? null,
        })),
      });
      if (!kept) throw notOpen();
      return this.view(tx, inspectionId);
    });
  }

  /** Makes a point that failed into a snag, once: the point's words and its note, on the project's snag list. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "inspection" })
  @Post("inspections/:inspectionId/points/:pointId/snag")
  @HttpCode(200)
  @ApiZodResponse(200, inspectionView)
  async snag(
    @Param("inspectionId", idParam) inspectionId: string,
    @Param("pointId", idParam) pointId: string,
  ): Promise<InspectionView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row } = await this.inspection(tx, inspectionId);
      const point = row.points.find((one) => one.id === pointId);
      if (!point) throw notFound("Point");
      // Asked twice (a phone that did not hear the answer): the snag is there already.
      if (point.snag) return this.view(tx, inspectionId);
      if (point.result !== "fail")
        throw new ConflictException({
          code: "point_not_failed",
          message: "Only a point that failed becomes a snag",
        });
      const raised = await raiseSiteItem(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: row.projectId,
        id: null,
        kind: "snag",
        item: {
          title: point.point.slice(0, 200),
          details: point.note,
          location: null,
          priority: "normal",
          assignedTo: null,
          dueOn: null,
        },
      });
      if (!raised || !(await linkPointSnag(tx, { pointId, snagId: raised.id })))
        throw new ConflictException({ code: "point_has_snag", message: "This point has a snag already" });
      return this.view(tx, inspectionId);
    });
  }

  /** Says the inspection is done. Every point has been looked at by then. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection" })
  @Post("inspections/:inspectionId/done")
  @HttpCode(200)
  @ApiZodResponse(200, inspectionView)
  async done(@Param("inspectionId", idParam) inspectionId: string): Promise<InspectionView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { row } = await this.inspection(tx, inspectionId);
      if (row.status !== "open") throw notOpen();
      if (row.counts.open > 0)
        throw new ConflictException({
          code: "points_unanswered",
          message: "Some points have not been looked at yet",
        });
      if (!(await setInspectionStatus(tx, { id: inspectionId, to: "done", userId: v.userId })))
        throw notOpen();
      return this.view(tx, inspectionId);
    });
  }

  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection" })
  @Post("inspections/:inspectionId/reopen")
  @HttpCode(200)
  @ApiZodResponse(200, inspectionView)
  async reopen(@Param("inspectionId", idParam) inspectionId: string): Promise<InspectionView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.inspection(tx, inspectionId);
      if (!(await setInspectionStatus(tx, { id: inspectionId, to: "open", userId: v.userId })))
        throw new ConflictException({ code: "inspection_open", message: "This inspection is open" });
      return this.view(tx, inspectionId);
    });
  }

  /** Removes an inspection that is still open and from which no snag was raised. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "inspection" })
  @Delete("inspections/:inspectionId")
  @HttpCode(200)
  @ApiZodResponse(200, made)
  async remove(@Param("inspectionId", idParam) inspectionId: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.inspection(tx, inspectionId);
      const gone = await deleteInspection(tx, inspectionId);
      if (gone === "in_use")
        throw new ConflictException({
          code: "inspection_in_use",
          message: "A snag was raised from this inspection, so it stays",
        });
      if (!gone) throw notOpen();
      return { id: inspectionId };
    });
  }
}
