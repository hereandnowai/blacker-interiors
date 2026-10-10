import {
  ConflictException,
  Controller,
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
  CHANGE_REQUEST_SOURCES,
  CHANGE_REQUEST_STATUSES,
  changeRequestSchema,
  declineChangeRequestSchema,
  formatChangeOrderNumber,
  SITE_VISIT_STATUSES,
  siteVisitOutcomeSchema,
  siteVisitSchema,
  type ChangeRequestInput,
  type SiteVisitInput,
} from "@designos/config";
import {
  addSiteVisit,
  closeSiteVisit,
  crmSettings,
  decideChangeRequest,
  findChangeRequests,
  findContracts,
  findProjects,
  findSiteVisits,
  raiseChangeRequest,
  updateSiteVisit,
  type ChangeRequestRow,
  type SiteVisitRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const requestView = z.object({
  id: z.uuid(),
  /** Counted per project: "Change request 2". */
  number: z.number().int(),
  title: z.string(),
  details: z.string().nullable(),
  askedBy: z.enum(CHANGE_REQUEST_SOURCES),
  status: z.enum(CHANGE_REQUEST_STATUSES),
  /** The change order it became: its contract, its number as shown ("CO-1") and its state. */
  changeOrder: z
    .object({ id: z.uuid(), contractId: z.uuid(), number: z.string(), status: z.string() })
    .nullable(),
  declineReason: z.string().nullable(),
  raisedBy: z.string().nullable(),
  raisedAt: z.iso.datetime(),
  decidedBy: z.string().nullable(),
  /** What the caller may do with it now: take it up in a change order, decline it, or open it again. */
  actions: z.array(z.enum(["convert", "decline", "reopen"])),
});
type RequestView = z.infer<typeof requestView>;
const requestList = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  items: z.array(requestView),
  /** The project's signed contracts, where a change order can be written; empty for who may not write one. */
  contracts: z.array(z.object({ id: z.uuid(), number: z.string() })),
});
const visitView = z.object({
  id: z.uuid(),
  visitOn: z.iso.date(),
  /** `HH:mm` on the workspace's clock; null when no time was given. */
  visitTime: z.string().nullable(),
  visitors: z.string(),
  purpose: z.string(),
  status: z.enum(SITE_VISIT_STATUSES),
  outcome: z.string().nullable(),
  enteredBy: z.string().nullable(),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(["edit", "done", "cancel"])),
});
type VisitView = z.infer<typeof visitView>;
const visitList = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  today: z.iso.date(),
  /** The latest day first. */
  items: z.array(visitView),
  canAdd: z.boolean(),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * Change requests and client visits (PRD M13, Phase 5 S8; P5-Q15, P5-Q17). Anyone on the project writes down a
 * change that the client or the site asks for; whoever writes contracts takes it up in a draft change order
 * (written on the contract, as in Phase 4, naming the request) or declines it with the reason. Staff who run
 * the site enter visits: the day, who comes and what for, and afterwards what came of it. The sender may choose
 * the id of a new one, so that sending it twice writes one. Every mutation is audited.
 */
@ApiTags("site")
@Controller()
export class SiteRequestsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canWrite: has("site.write"),
      canContract: has("contracts.write"),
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

  private toRequest(row: ChangeRequestRow): RequestView {
    const v = this.viewer();
    return {
      id: row.id,
      number: row.seq,
      title: row.title,
      details: row.details,
      askedBy: row.askedBy,
      status: row.status,
      changeOrder: row.changeOrder
        ? {
            id: row.changeOrder.id,
            contractId: row.changeOrder.contractId,
            number: formatChangeOrderNumber(row.changeOrder.seq),
            status: row.changeOrder.status,
          }
        : null,
      declineReason: row.declineReason,
      raisedBy: row.raisedBy,
      raisedAt: row.createdAt.toISOString(),
      decidedBy: row.decidedBy,
      actions: !v.canContract
        ? []
        : row.status === "open"
          ? ["convert", "decline"]
          : row.status === "declined"
            ? ["reopen"]
            : [],
    };
  }

  private async request(tx: TenantTx, id: string): Promise<ChangeRequestRow> {
    const [row] = await findChangeRequests(tx, { id });
    if (!row) throw notFound("Change request");
    await this.project(tx, row.projectId, "Change request");
    return row;
  }

  @RequirePermissions("site.read")
  @Get("projects/:id/change-requests")
  @ApiZodResponse(200, requestList)
  async requests(@Param("id", idParam) id: string): Promise<z.infer<typeof requestList>> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const rows = await findChangeRequests(tx, { projectId: id });
      const contracts = this.viewer().canContract
        ? (await findContracts(tx, { projectId: id })).filter((c) => c.status === "signed")
        : [];
      return {
        project,
        items: rows.map((row) => this.toRequest(row)),
        contracts: contracts.map((c) => ({ id: c.id, number: c.number })),
      };
    });
  }

  /** Writes a change request down. Anyone on the project may; with an id that was used before, nothing changes. */
  @RequirePermissions("site.read")
  @AuditEntity({ type: "change_request", captureResult: true })
  @Post("projects/:id/change-requests")
  @HttpCode(200)
  @ApiZodBody(changeRequestSchema)
  @ApiZodResponse(200, requestView)
  async raise(
    @Param("id", idParam) id: string,
    @ZodBody(changeRequestSchema) body: ChangeRequestInput,
  ): Promise<RequestView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const raised = await raiseChangeRequest(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        id: body.id ?? null,
        title: body.title,
        details: body.details ?? null,
        askedBy: body.askedBy,
      });
      if (!raised)
        throw new ConflictException({ code: "id_taken", message: "That id belongs to something else" });
      return this.toRequest(await this.request(tx, raised.id));
    });
  }

  @RequirePermissions("site.read")
  @Get("change-requests/:requestId")
  @ApiZodResponse(200, requestView)
  async oneRequest(@Param("requestId", idParam) requestId: string): Promise<RequestView> {
    return this.tdb.run(async (tx) => this.toRequest(await this.request(tx, requestId)));
  }

  /** Declines a change request that is open, with the reason. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "change_request", captureResult: true })
  @Post("change-requests/:requestId/decline")
  @HttpCode(200)
  @ApiZodBody(declineChangeRequestSchema)
  @ApiZodResponse(200, requestView)
  async decline(
    @Param("requestId", idParam) requestId: string,
    @ZodBody(declineChangeRequestSchema) body: z.infer<typeof declineChangeRequestSchema>,
  ): Promise<RequestView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.request(tx, requestId);
      if (
        !(await decideChangeRequest(tx, {
          id: requestId,
          to: "declined",
          userId: v.userId,
          reason: body.reason,
        }))
      )
        throw new ConflictException({
          code: "change_request_decided",
          message: "This change request was taken up or declined already",
        });
      return this.toRequest(await this.request(tx, requestId));
    });
  }

  /** Opens a declined change request again. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "change_request" })
  @Post("change-requests/:requestId/reopen")
  @HttpCode(200)
  @ApiZodResponse(200, requestView)
  async reopen(@Param("requestId", idParam) requestId: string): Promise<RequestView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.request(tx, requestId);
      if (!(await decideChangeRequest(tx, { id: requestId, to: "open", userId: v.userId, reason: null })))
        throw new ConflictException({
          code: "change_request_not_declined",
          message: "Only a declined change request is opened again",
        });
      return this.toRequest(await this.request(tx, requestId));
    });
  }

  private toVisit(row: SiteVisitRow): VisitView {
    const planned = this.viewer().canWrite && row.status === "planned";
    return {
      id: row.id,
      visitOn: row.visitOn,
      visitTime: row.visitTime,
      visitors: row.visitors,
      purpose: row.purpose,
      status: row.status,
      outcome: row.outcome,
      enteredBy: row.enteredBy,
      actions: planned ? ["edit", "done", "cancel"] : [],
    };
  }

  private async visit(tx: TenantTx, id: string): Promise<SiteVisitRow> {
    const [row] = await findSiteVisits(tx, { id });
    if (!row) throw notFound("Visit");
    await this.project(tx, row.projectId, "Visit");
    return row;
  }

  private write(body: SiteVisitInput) {
    return {
      visitOn: body.visitOn,
      visitTime: body.visitTime ?? null,
      visitors: body.visitors,
      purpose: body.purpose,
    };
  }

  @RequirePermissions("site.read")
  @Get("projects/:id/visits")
  @ApiZodResponse(200, visitList)
  async visits(@Param("id", idParam) id: string): Promise<z.infer<typeof visitList>> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const { timezone } = await crmSettings(tx, this.viewer().tenantId);
      return {
        project,
        today: new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date()),
        items: (await findSiteVisits(tx, { projectId: id })).map((row) => this.toVisit(row)),
        canAdd: this.viewer().canWrite,
      };
    });
  }

  /** Enters a visit. With an id that was used before for the same project, nothing changes. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_visit", captureResult: true })
  @Post("projects/:id/visits")
  @HttpCode(200)
  @ApiZodBody(siteVisitSchema)
  @ApiZodResponse(200, visitView)
  async addVisit(
    @Param("id", idParam) id: string,
    @ZodBody(siteVisitSchema) body: SiteVisitInput,
  ): Promise<VisitView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const added = await addSiteVisit(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        id: body.id ?? null,
        visit: this.write(body),
      });
      if (!added)
        throw new ConflictException({ code: "id_taken", message: "That id belongs to something else" });
      return this.toVisit(await this.visit(tx, added.id));
    });
  }

  private gone(): ConflictException {
    return new ConflictException({
      code: "visit_not_planned",
      message: "This visit has taken place or was called off",
    });
  }

  /** Changes a visit that is still planned. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_visit", captureResult: true })
  @Put("visits/:visitId")
  @ApiZodBody(siteVisitSchema)
  @ApiZodResponse(200, visitView)
  async changeVisit(
    @Param("visitId", idParam) visitId: string,
    @ZodBody(siteVisitSchema) body: SiteVisitInput,
  ): Promise<VisitView> {
    return this.tdb.run(async (tx) => {
      await this.visit(tx, visitId);
      if (!(await updateSiteVisit(tx, { id: visitId, visit: this.write(body) }))) throw this.gone();
      return this.toVisit(await this.visit(tx, visitId));
    });
  }

  /** Records what came of a visit that took place. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_visit", captureResult: true })
  @Post("visits/:visitId/done")
  @HttpCode(200)
  @ApiZodBody(siteVisitOutcomeSchema)
  @ApiZodResponse(200, visitView)
  async visited(
    @Param("visitId", idParam) visitId: string,
    @ZodBody(siteVisitOutcomeSchema) body: z.infer<typeof siteVisitOutcomeSchema>,
  ): Promise<VisitView> {
    return this.tdb.run(async (tx) => {
      await this.visit(tx, visitId);
      if (!(await closeSiteVisit(tx, { id: visitId, to: "done", outcome: body.outcome }))) throw this.gone();
      return this.toVisit(await this.visit(tx, visitId));
    });
  }

  /** Calls a planned visit off, with the reason. */
  @RequirePermissions("site.write")
  @AuditEntity({ type: "site_visit", captureResult: true })
  @Post("visits/:visitId/cancel")
  @HttpCode(200)
  @ApiZodBody(siteVisitOutcomeSchema)
  @ApiZodResponse(200, visitView)
  async calledOff(
    @Param("visitId", idParam) visitId: string,
    @ZodBody(siteVisitOutcomeSchema) body: z.infer<typeof siteVisitOutcomeSchema>,
  ): Promise<VisitView> {
    return this.tdb.run(async (tx) => {
      await this.visit(tx, visitId);
      if (!(await closeSiteVisit(tx, { id: visitId, to: "cancelled", outcome: body.outcome })))
        throw this.gone();
      return this.toVisit(await this.visit(tx, visitId));
    });
  }
}
