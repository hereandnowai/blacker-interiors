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
import { findActivities, findLeads, openFollowUps, type ActivityRow, type TenantTx } from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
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

/**
 * Activities and follow-ups on a lead (PRD M1, Phase 1 S4). They follow the lead's access rule: whoever may see the
 * lead (`leads.read`, own leads unless `leads.read_all`) sees its activities, and `leads.write` adds and changes them.
 * A follow-up is given to the caller unless they hold `leads.assign`. Removing an entry is for its author or for
 * someone with `leads.delete`. Every mutation is audited by the interceptor in the same transaction.
 */
@ApiTags("activities")
@Controller()
export class ActivitiesController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer(): { userId: string; seesAll: boolean; canAssign: boolean; canDelete: boolean } {
    const ctx = requestContext.require();
    return {
      userId: ctx.principal?.userId ?? "",
      seesAll: ctx.permissions?.has("leads.read_all") ?? false,
      canAssign: ctx.permissions?.has("leads.assign") ?? false,
      canDelete: ctx.permissions?.has("leads.delete") ?? false,
    };
  }

  private async assertLeadVisible(tx: TenantTx, leadId: string): Promise<void> {
    const v = this.viewer();
    const [lead] = await findLeads(tx, { id: leadId, ...(v.seesAll ? {} : { visibleToOwner: v.userId }) });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
  }

  /** The activity, if it exists and its lead is visible to the caller; otherwise "not found". */
  private async visible(tx: TenantTx, id: string): Promise<ActivityRow> {
    const v = this.viewer();
    const [activity] = await findActivities(tx, { id });
    const [lead] = activity
      ? await findLeads(tx, { id: activity.leadId, ...(v.seesAll ? {} : { visibleToOwner: v.userId }) })
      : [];
    if (!activity || !lead) throw new NotFoundException({ code: "not_found", message: "Activity not found" });
    return activity;
  }

  private async assignee(tx: TenantTx, requested: string | undefined): Promise<string> {
    const v = this.viewer();
    const userId = requested ?? v.userId;
    if (userId === v.userId) return userId;
    if (!v.canAssign) {
      throw new ForbiddenException({
        code: "missing_permission",
        message: "Missing permission",
        details: { missing: ["leads.assign"] },
      });
    }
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

  @RequirePermissions("leads.read")
  @Get("leads/:id/activities")
  @ApiZodResponse(200, activityList)
  async list(@Param("id", idParam) id: string): Promise<z.infer<typeof activityList>> {
    return this.tdb.run(async (tx) => {
      await this.assertLeadVisible(tx, id);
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
  async create(
    @Param("id", idParam) leadId: string,
    @ZodBody(createActivityBody) body: CreateActivityBody,
  ): Promise<ActivityResponse> {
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
      await this.assertLeadVisible(tx, leadId);
      const row = await tx.activities.create({
        data: {
          tenant_id: tenantId,
          lead_id: leadId,
          kind: body.kind,
          summary: body.summary ?? null,
          due_at: body.dueAt ? new Date(body.dueAt) : null,
          done_at: doneAt,
          assignee_user_id: body.dueAt ? await this.assignee(tx, body.assigneeUserId) : null,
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

  /** Open follow-ups, soonest first: the caller's own ("My day") or all of those on leads the caller may see. */
  @RequirePermissions("leads.read")
  @Get("follow-ups")
  @ApiZodResponse(200, followUpList)
  async followUps(
    @Query(new ZodValidationPipe(followUpQuery)) q: FollowUpQuery,
  ): Promise<z.infer<typeof followUpList>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const rows = await openFollowUps(tx, {
        ...(q.scope === "mine" ? { assignee: v.userId } : {}),
        ...(v.seesAll ? {} : { visibleToOwner: v.userId }),
        limit: q.limit,
      });
      return {
        items: rows.map((r) => ({ ...r, ...toResponse(r), dueAt: r.dueAt.toISOString() })),
        timezone: await this.timezone(tx),
      };
    });
  }

  @RequirePermissions("leads.read", "leads.write")
  @AuditEntity({ type: "activity" })
  @Patch("activities/:id")
  @ApiZodBody(updateActivityBody)
  @ApiZodResponse(200, activityResponse)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateActivityBody) body: UpdateActivityBody,
  ): Promise<ActivityResponse> {
    return this.tdb.run(async (tx) => {
      const current = await this.visible(tx, id);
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
          ? await this.assignee(tx, body.assigneeUserId)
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
  @RequirePermissions("leads.read", "leads.write")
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
      const current = await this.visible(tx, id);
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

  @RequirePermissions("leads.read", "leads.write")
  @AuditEntity({ type: "activity" })
  @Delete("activities/:id")
  @HttpCode(200)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const current = await this.visible(tx, id);
      if (current.createdBy !== v.userId && !v.canDelete) {
        throw new ForbiddenException({
          code: "missing_permission",
          message: "Only the person who added this entry, or someone who may delete leads, can remove it",
          details: { missing: ["leads.delete"] },
        });
      }
      await tx.activities.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }
}
