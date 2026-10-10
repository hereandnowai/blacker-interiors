import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  findActivities,
  findLeads,
  findProjects,
  leadStageHistory,
  openFollowUps,
  type ActivityRow,
  type Reach,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions, TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  activityList,
  activityResponse,
  completeActivityBody,
  createActivityBody,
  followUpList,
  followUpQuery,
  hasPlace,
  projectTimeline,
  updateActivityBody,
  type ActivityResponse,
  type CompleteActivityBody,
  type CreateActivityBody,
  type FollowUpQuery,
  type UpdateActivityBody,
} from "./activities.dto.js";

const idParam = new ZodValidationPipe(z.uuid());
/** A logged activity may be stamped slightly ahead of the server's clock, never properly in the future. */
const CLOCK_SKEW_MS = 5 * 60_000;

const toResponse = (a: ActivityRow): ActivityResponse => ({
  ...a,
  dueAt: a.dueAt?.toISOString() ?? null,
  doneAt: a.doneAt?.toISOString() ?? null,
  createdAt: a.createdAt.toISOString(),
});

type Target = { leadId: string } | { projectId: string };

/**
 * Activities and follow-ups (PRD M1 and M2, Phase 1 S4 and S8). An activity sits on a lead, on a project, or on both
 * (the history a converted lead shares with its project), and follows their access rules:
 * - on a lead: whoever may see the lead (`leads.read`, own leads unless `leads.read_all`) sees it; `leads.write` adds
 *   and changes;
 * - on a project: whoever may see the project (`projects.read`, the projects they are on unless `projects.read_all`)
 *   sees it and may log, plan and finish work on it, since that is what a team does.
 * A follow-up is given to the caller unless they may hand out work (`leads.assign` on a lead, `projects.write` on a
 * project). An entry is removed by its author, or by someone who may delete the lead or the project. Every mutation
 * is audited by the interceptor in the same transaction.
 */
@ApiTags("activities")
@Controller()
export class ActivitiesController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    const userId = ctx.principal?.userId ?? "";
    const reach = (read: string, all: string): Reach =>
      !has(read) ? "none" : has(all) ? "all" : { of: userId };
    return {
      userId,
      has,
      leads: reach("leads.read", "leads.read_all"),
      projects: reach("projects.read", "projects.read_all"),
    };
  }

  private async leadVisible(tx: TenantTx, leadId: string): Promise<boolean> {
    const { leads } = this.viewer();
    if (leads === "none") return false;
    const [lead] = await findLeads(tx, {
      id: leadId,
      ...(leads === "all" ? {} : { visibleToOwner: leads.of }),
    });
    return lead !== undefined;
  }

  private async projectVisible(tx: TenantTx, projectId: string): Promise<boolean> {
    const { projects } = this.viewer();
    if (projects === "none") return false;
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(projects === "all" ? {} : { memberUserId: projects.of }),
    });
    return project !== undefined;
  }

  private async assertTarget(tx: TenantTx, target: Target): Promise<void> {
    const seen =
      "leadId" in target
        ? await this.leadVisible(tx, target.leadId)
        : await this.projectVisible(tx, target.projectId);
    if (!seen) {
      throw new NotFoundException({
        code: "not_found",
        message: "leadId" in target ? "Lead not found" : "Project not found",
      });
    }
  }

  /**
   * The activity, if the caller can reach it through its lead or its project; otherwise "not found". With `write`,
   * the caller must also be allowed to change it by one of those routes.
   */
  private async reachable(
    tx: TenantTx,
    id: string,
    write: boolean,
  ): Promise<{ activity: ActivityRow; viaLead: boolean; viaProject: boolean }> {
    const v = this.viewer();
    const [activity] = await findActivities(tx, { id });
    const viaLead = Boolean(activity?.leadId) && (await this.leadVisible(tx, activity?.leadId ?? ""));
    const viaProject =
      Boolean(activity?.projectId) && (await this.projectVisible(tx, activity?.projectId ?? ""));
    if (!activity || (!viaLead && !viaProject)) {
      throw new NotFoundException({ code: "not_found", message: "Activity not found" });
    }
    if (write && !viaProject && !v.has("leads.write")) this.forbid("leads.write");
    return { activity, viaLead, viaProject };
  }

  private forbid(missing: string): never {
    throw new ForbiddenException({
      code: "missing_permission",
      message: "Missing permission",
      details: { missing: [missing] },
    });
  }

  private async assignee(tx: TenantTx, requested: string | undefined, onProject: boolean): Promise<string> {
    const v = this.viewer();
    const userId = requested ?? v.userId;
    if (userId === v.userId) return userId;
    const needed = onProject ? "projects.write" : "leads.assign";
    if (!v.has(needed)) this.forbid(needed);
    const member = await tx.memberships.findFirst({
      where: { user_id: userId, status: "active" },
      select: { id: true },
    });
    if (!member) {
      throw new BadRequestException({
        code: "invalid_assignee",
        message: "The follow-up must be given to an active member of this workspace",
        details: { field: "assigneeUserId" },
      });
    }
    return userId;
  }

  private async timezone(tx: TenantTx): Promise<string> {
    const id = requestContext.requireTenant().id;
    const t = await tx.tenants.findUnique({ where: { id }, select: { timezone: true } });
    if (!t) throw new NotFoundException({ code: "not_found", message: "Tenant not found" });
    return t.timezone;
  }

  private async read(tx: TenantTx, id: string): Promise<ActivityResponse> {
    const [activity] = await findActivities(tx, { id });
    if (!activity) throw new Error("Saved activity is not readable");
    return toResponse(activity);
  }

  private async createFor(target: Target, body: CreateActivityBody): Promise<ActivityResponse> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    const doneAt = body.dueAt ? null : body.doneAt ? new Date(body.doneAt) : new Date();
    if (doneAt && doneAt.getTime() > Date.now() + CLOCK_SKEW_MS) {
      throw new BadRequestException({
        code: "done_in_future",
        message: "Something that happened cannot be in the future. Plan it as a follow-up instead.",
        details: { field: "doneAt" },
      });
    }
    return this.tdb.run(async (tx) => {
      await this.assertTarget(tx, target);
      const row = await tx.activities.create({
        data: {
          tenant_id: tenantId,
          lead_id: "leadId" in target ? target.leadId : null,
          project_id: "projectId" in target ? target.projectId : null,
          kind: body.kind,
          summary: body.summary ?? null,
          due_at: body.dueAt ? new Date(body.dueAt) : null,
          done_at: doneAt,
          assignee_user_id: body.dueAt
            ? await this.assignee(tx, body.assigneeUserId, "projectId" in target)
            : null,
          location_text: body.locationText ?? null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          created_by: v.userId,
        },
        select: { id: true },
      });
      return this.read(tx, row.id);
    });
  }

  @RequirePermissions("leads.read")
  @Get("leads/:id/activities")
  @ApiZodResponse(200, activityList)
  async list(@Param("id", idParam) id: string): Promise<z.infer<typeof activityList>> {
    return this.tdb.run(async (tx) => {
      await this.assertTarget(tx, { leadId: id });
      return {
        items: (await findActivities(tx, { leadId: id })).map(toResponse),
        timezone: await this.timezone(tx),
      };
    });
  }

  @RequirePermissions("leads.read", "leads.write")
  @AuditEntity({ type: "activity" })
  @Post("leads/:id/activities")
  @ApiZodBody(createActivityBody)
  @ApiZodResponse(201, activityResponse, "Created")
  create(
    @Param("id", idParam) leadId: string,
    @ZodBody(createActivityBody) body: CreateActivityBody,
  ): Promise<ActivityResponse> {
    return this.createFor({ leadId }, body);
  }

  /**
   * A project's unified timeline: everything logged or planned on it, the history it inherited from its lead, and that
   * lead's stage changes.
   */
  @RequirePermissions("projects.read")
  @Get("projects/:id/activities")
  @ApiZodResponse(200, projectTimeline)
  async projectTimeline(@Param("id", idParam) id: string): Promise<z.infer<typeof projectTimeline>> {
    return this.tdb.run(async (tx) => {
      await this.assertTarget(tx, { projectId: id });
      const [project] = await findProjects(tx, { id });
      const stages = project?.sourceLeadId ? await leadStageHistory(tx, project.sourceLeadId) : [];
      return {
        items: (await findActivities(tx, { projectId: id })).map(toResponse),
        stageEvents: stages.map((e) => ({ ...e, at: e.at.toISOString() })),
        timezone: await this.timezone(tx),
      };
    });
  }

  /** Anyone on the project's team may log what happened and plan what is next. */
  @RequirePermissions("projects.read")
  @AuditEntity({ type: "activity" })
  @Post("projects/:id/activities")
  @ApiZodBody(createActivityBody)
  @ApiZodResponse(201, activityResponse, "Created")
  createOnProject(
    @Param("id", idParam) projectId: string,
    @ZodBody(createActivityBody) body: CreateActivityBody,
  ): Promise<ActivityResponse> {
    return this.createFor({ projectId }, body);
  }

  /**
   * Open follow-ups, soonest first: the caller's own ("My day") or all of those on the leads and projects the caller
   * may see. Open to every member: someone with no access to leads or projects simply gets an empty list.
   */
  @TenantMember()
  @Get("follow-ups")
  @ApiZodResponse(200, followUpList)
  async followUps(
    @Query(new ZodValidationPipe(followUpQuery)) q: FollowUpQuery,
  ): Promise<z.infer<typeof followUpList>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const rows = await openFollowUps(tx, {
        ...(q.scope === "mine" ? { assignee: v.userId } : {}),
        leads: v.leads,
        projects: v.projects,
        limit: q.limit,
      });
      return {
        items: rows.map((r) => ({ ...r, ...toResponse(r), dueAt: r.dueAt.toISOString() })),
        timezone: await this.timezone(tx),
      };
    });
  }

  @TenantMember()
  @AuditEntity({ type: "activity" })
  @Patch("activities/:id")
  @ApiZodBody(updateActivityBody)
  @ApiZodResponse(200, activityResponse)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateActivityBody) body: UpdateActivityBody,
  ): Promise<ActivityResponse> {
    return this.tdb.run(async (tx) => {
      const { activity: current, viaProject } = await this.reachable(tx, id, true);
      const open = current.doneAt === null;
      if (!open && (body.dueAt !== undefined || body.assigneeUserId !== undefined)) {
        throw new ConflictException({
          code: "already_done",
          message: "This follow-up is already done; it cannot be rescheduled or reassigned",
        });
      }
      const touchesPlace =
        body.locationText !== undefined || body.latitude !== undefined || body.longitude !== undefined;
      if (touchesPlace && !hasPlace(current.kind)) {
        throw new BadRequestException({
          code: "validation_failed",
          message: "Only a site visit or a meeting has a place",
          details: { field: "locationText" },
        });
      }
      if (current.kind === "note" && body.summary === null) {
        throw new BadRequestException({
          code: "validation_failed",
          message: "A note needs text",
          details: { field: "summary" },
        });
      }
      const assignee =
        body.assigneeUserId !== undefined && body.assigneeUserId !== current.assignee?.userId
          ? await this.assignee(tx, body.assigneeUserId, viaProject)
          : undefined;
      await tx.activities.update({
        where: { id },
        data: {
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
          // A new time means a new reminder.
          ...(body.dueAt !== undefined ? { due_at: new Date(body.dueAt), reminded_at: null } : {}),
          ...(assignee !== undefined ? { assignee_user_id: assignee } : {}),
          ...(body.locationText !== undefined ? { location_text: body.locationText } : {}),
          ...(body.latitude !== undefined
            ? { latitude: body.latitude, longitude: body.longitude ?? null }
            : {}),
        },
        select: { id: true },
      });
      return this.read(tx, id);
    });
  }

  /** Marks a follow-up as done now. Doing it twice is refused so that the time it was done never moves. */
  @TenantMember()
  @AuditEntity({ type: "activity" })
  @Post("activities/:id/complete")
  @HttpCode(200)
  @ApiZodBody(completeActivityBody)
  @ApiZodResponse(200, activityResponse)
  async complete(
    @Param("id", idParam) id: string,
    @ZodBody(completeActivityBody) body: CompleteActivityBody,
  ): Promise<ActivityResponse> {
    return this.tdb.run(async (tx) => {
      const { activity: current } = await this.reachable(tx, id, true);
      if (current.doneAt !== null) {
        throw new ConflictException({ code: "already_done", message: "This follow-up is already done" });
      }
      await tx.activities.update({
        where: { id },
        data: { done_at: new Date(), ...(body.summary != null ? { summary: body.summary } : {}) },
        select: { id: true },
      });
      return this.read(tx, id);
    });
  }

  @TenantMember()
  @AuditEntity({ type: "activity" })
  @Delete("activities/:id")
  @HttpCode(200)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { activity: current, viaLead, viaProject } = await this.reachable(tx, id, true);
      const mayRemove =
        current.createdBy === v.userId ||
        (viaLead && v.has("leads.delete")) ||
        (viaProject && v.has("projects.delete"));
      if (!mayRemove) {
        throw new ForbiddenException({
          code: "missing_permission",
          message:
            "Only the person who added this entry, or someone who may delete the record, can remove it",
          details: { missing: [viaProject && !viaLead ? "projects.delete" : "leads.delete"] },
        });
      }
      await tx.activities.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }
}
