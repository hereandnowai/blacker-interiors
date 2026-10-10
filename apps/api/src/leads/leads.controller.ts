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
  assignLead,
  notifyLeadAssigned,
  awaitingFirstResponse,
  convertLead,
  findClients,
  crmSettings,
  findDuplicateLeads,
  findLeads,
  firstResponseDue,
  getPipeline,
  leadStageHistory,
  mergeLeads,
  moveLead,
  type LeadRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { toE164 } from "../common/phone.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  awaitingResponseList,
  convertLeadBody,
  convertLeadResponse,
  createLeadBody,
  duplicateList,
  leadHistory,
  leadListQuery,
  leadPage,
  leadResponse,
  matchingClients,
  mergeLeadBody,
  moveLeadBody,
  updateLeadBody,
  type CreateLeadBody,
  type LeadListQuery,
  type ConvertLeadBody,
  type LeadResponse,
  type MergeLeadBody,
  type MoveLeadBody,
  type UpdateLeadBody,
} from "./leads.dto.js";

const idParam = new ZodValidationPipe(z.uuid());

const toResponse = (l: LeadRow): LeadResponse => ({
  ...l,
  firstResponseDueAt: l.firstResponseDueAt?.toISOString() ?? null,
  firstResponseAt: l.firstResponseAt?.toISOString() ?? null,
  createdAt: l.createdAt.toISOString(),
  updatedAt: l.updatedAt.toISOString(),
});

/**
 * Leads (PRD M1, Phase 1 S2). Record-level rule (P1-Q6): `leads.read` shows a user the leads they own;
 * `leads.read_all` shows every lead in the workspace. A lead the caller may not see is reported as not found.
 * Changing the owner needs `leads.assign`. Every mutation is audited by the interceptor in the same transaction.
 */
@ApiTags("leads")
@Controller("leads")
export class LeadsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer(): { userId: string; seesAll: boolean; canAssign: boolean } {
    const ctx = requestContext.require();
    return {
      userId: ctx.principal?.userId ?? "",
      seesAll: ctx.permissions?.has("leads.read_all") ?? false,
      canAssign: ctx.permissions?.has("leads.assign") ?? false,
    };
  }

  private async visible(tx: TenantTx, id: string): Promise<LeadRow> {
    const v = this.viewer();
    const [lead] = await findLeads(tx, { id, ...(v.seesAll ? {} : { visibleToOwner: v.userId }) });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    return lead;
  }

  private async tenantDefaults(tx: TenantTx): Promise<{ region: string; currency: string }> {
    const id = requestContext.requireTenant().id;
    const t = await tx.tenants.findUnique({ where: { id }, select: { region: true, base_currency: true } });
    if (!t) throw new NotFoundException({ code: "not_found", message: "Tenant not found" });
    return { region: t.region.trim(), currency: t.base_currency.trim() };
  }

  private phone(raw: string | null | undefined, region: string): string | null | undefined {
    if (raw === undefined || raw === null) return raw;
    const e164 = toE164(raw, region);
    if (!e164) {
      throw new BadRequestException({
        code: "invalid_phone",
        message: "Enter a valid phone number, with the country code if it is outside your country",
        details: { field: "phone" },
      });
    }
    return e164;
  }

  private async assertMember(tx: TenantTx, userId: string): Promise<void> {
    const member = await tx.memberships.findFirst({
      where: { user_id: userId, status: "active" },
      select: { id: true },
    });
    if (!member) {
      throw new BadRequestException({
        code: "invalid_owner",
        message: "The owner must be an active member of this workspace",
        details: { field: "ownerUserId" },
      });
    }
  }

  @RequirePermissions("leads.read")
  @Get()
  @ApiZodResponse(200, leadPage)
  async list(
    @Query(new ZodValidationPipe(leadListQuery)) q: LeadListQuery,
  ): Promise<z.infer<typeof leadPage>> {
    const v = this.viewer();
    // A cursor is "time|id" for the newest-first order and "score|time|id" for the score order.
    const byScore = q.sort === "score";
    let cursor: { at: Date; id: string; score?: number } | undefined;
    if (q.cursor) {
      const parts = Buffer.from(q.cursor, "base64url").toString("utf8").split("|");
      const [score, at, id] = byScore ? parts : [undefined, ...parts];
      cursor = { at: new Date(at ?? ""), id: id ?? "", ...(byScore ? { score: Number(score) } : {}) };
      const badScore = byScore && !/^\d{1,3}$/.test(score ?? "");
      if (
        parts.length !== (byScore ? 3 : 2) ||
        badScore ||
        Number.isNaN(cursor.at.getTime()) ||
        !z.uuid().safeParse(cursor.id).success
      ) {
        throw new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });
      }
    }
    const owner = q.owner === "me" ? v.userId : q.owner;
    const rows = await this.tdb.run((tx) =>
      findLeads(tx, {
        ...(v.seesAll ? {} : { visibleToOwner: v.userId }),
        ...(q.q ? { q: q.q } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.stageId ? { stageId: q.stageId } : {}),
        ...(q.source ? { source: q.source } : {}),
        ...(owner ? { owner } : {}),
        ...(cursor ? { cursor } : {}),
        sort: q.sort,
        limit: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toResponse),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(
              `${byScore ? `${String(last.score)}|` : ""}${last.createdAt.toISOString()}|${last.id}`,
            ).toString("base64url")
          : null,
    };
  }

  /**
   * The caller's open leads that nobody has answered yet, most urgent first ("My day"). Someone who sees every lead
   * also gets the ones without an owner, since they are the person who can pick them up or hand them out.
   */
  @RequirePermissions("leads.read")
  @Get("awaiting-response")
  @ApiZodResponse(200, awaitingResponseList)
  async awaitingResponse(): Promise<z.infer<typeof awaitingResponseList>> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const rows = await awaitingFirstResponse(tx, { owner: v.userId, orUnassigned: v.seesAll });
      return {
        items: rows.map((r) => ({ ...r, dueAt: r.dueAt.toISOString() })),
        timezone: (await crmSettings(tx, tenantId)).timezone,
      };
    });
  }

  @RequirePermissions("leads.read")
  @Get(":id")
  @ApiZodResponse(200, leadResponse)
  async get(@Param("id", idParam) id: string): Promise<LeadResponse> {
    return toResponse(await this.tdb.run((tx) => this.visible(tx, id)));
  }

  @RequirePermissions("leads.write")
  @AuditEntity({ type: "lead" })
  @Post()
  @ApiZodBody(createLeadBody)
  @ApiZodResponse(201, leadResponse, "Created")
  async create(@ZodBody(createLeadBody) body: CreateLeadBody): Promise<LeadResponse> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    // Someone who sees only their own leads creates leads for themselves; assigning to another person needs leads.assign.
    const owner = body.ownerUserId ?? (v.seesAll ? null : v.userId);
    if (owner !== null && owner !== v.userId && !v.canAssign) {
      throw new ForbiddenException({
        code: "missing_permission",
        message: "Missing permission",
        details: { missing: ["leads.assign"] },
      });
    }
    return this.tdb.run(async (tx) => {
      const defaults = await this.tenantDefaults(tx);
      if (owner) await this.assertMember(tx, owner);
      // No owner given: the workspace's assignment rules decide (by source or area, then round robin), if it has any.
      const assigned =
        owner ??
        (await assignLead(tx, tenantId, {
          source: body.source,
          city: body.city ?? null,
          locality: body.locality ?? null,
        }));
      const hasBudget = body.budgetMinMinor != null || body.budgetMaxMinor != null;
      // A new lead starts in the first open stage (creating the default pipeline for a workspace that has none yet).
      const first = (await getPipeline(tx, tenantId)).stages.find((s) => s.kind === "open");
      if (!first) throw new Error("The pipeline has no open stage");
      const row = await tx.leads.create({
        data: {
          tenant_id: tenantId,
          stage_id: first.id,
          name: body.name,
          phone: this.phone(body.phone, defaults.region) ?? null,
          email: body.email?.toLowerCase() ?? null,
          source: body.source,
          property_type: body.propertyType ?? null,
          configuration: body.configuration ?? null,
          locality: body.locality ?? null,
          city: body.city ?? null,
          budget_min_minor: body.budgetMinMinor ?? null,
          budget_max_minor: body.budgetMaxMinor ?? null,
          budget_currency: hasBudget ? defaults.currency : null,
          notes: body.notes ?? null,
          owner_user_id: assigned,
          // The first-response timer starts now and runs in the workspace's working hours only.
          first_response_due_at: firstResponseDue(await crmSettings(tx, tenantId), new Date()),
          created_by: v.userId,
        },
        select: { id: true },
      });
      // News only to someone who did not take the lead themselves; the rules have no author.
      if (assigned) {
        await notifyLeadAssigned(tx, {
          leadId: row.id,
          userId: assigned,
          byUserId: owner ? v.userId : null,
        });
      }
      const [lead] = await findLeads(tx, { id: row.id });
      if (!lead) throw new Error("Created lead is not readable");
      return toResponse(lead);
    });
  }

  @RequirePermissions("leads.read", "leads.write")
  @AuditEntity({ type: "lead" })
  @Patch(":id")
  @ApiZodBody(updateLeadBody)
  @ApiZodResponse(200, leadResponse)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateLeadBody) body: UpdateLeadBody,
  ): Promise<LeadResponse> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const current = await this.visible(tx, id);
      const defaults = await this.tenantDefaults(tx);
      if (body.ownerUserId !== undefined && body.ownerUserId !== (current.owner?.userId ?? null)) {
        if (!v.canAssign) {
          throw new ForbiddenException({
            code: "missing_permission",
            message: "Missing permission",
            details: { missing: ["leads.assign"] },
          });
        }
        if (body.ownerUserId) await this.assertMember(tx, body.ownerUserId);
      }
      const min = body.budgetMinMinor === undefined ? current.budgetMinMinor : body.budgetMinMinor;
      const max = body.budgetMaxMinor === undefined ? current.budgetMaxMinor : body.budgetMaxMinor;
      if (min != null && max != null && min > max) {
        throw new BadRequestException({
          code: "validation_failed",
          message: "The minimum budget must not be above the maximum",
          details: { field: "budgetMinMinor" },
        });
      }
      const phone = this.phone(body.phone, defaults.region);
      await tx.leads.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(body.email !== undefined ? { email: body.email?.toLowerCase() ?? null } : {}),
          ...(body.source !== undefined ? { source: body.source } : {}),
          ...(body.propertyType !== undefined ? { property_type: body.propertyType } : {}),
          ...(body.configuration !== undefined ? { configuration: body.configuration } : {}),
          ...(body.locality !== undefined ? { locality: body.locality } : {}),
          ...(body.city !== undefined ? { city: body.city } : {}),
          ...(body.budgetMinMinor !== undefined ? { budget_min_minor: body.budgetMinMinor } : {}),
          ...(body.budgetMaxMinor !== undefined ? { budget_max_minor: body.budgetMaxMinor } : {}),
          ...(body.budgetMinMinor !== undefined || body.budgetMaxMinor !== undefined
            ? {
                budget_currency:
                  min != null || max != null ? (current.budgetCurrency ?? defaults.currency) : null,
              }
            : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.ownerUserId !== undefined ? { owner_user_id: body.ownerUserId } : {}),
        },
        select: { id: true },
      });
      if (body.ownerUserId && body.ownerUserId !== (current.owner?.userId ?? null)) {
        await notifyLeadAssigned(tx, { leadId: id, userId: body.ownerUserId, byUserId: v.userId });
      }
      const [lead] = await findLeads(tx, { id });
      if (!lead) throw new Error("Updated lead is not readable");
      return toResponse(lead);
    });
  }

  /** Moves the lead to another pipeline stage and records the move in its history. */
  @RequirePermissions("leads.read", "leads.write")
  @AuditEntity({ type: "lead" })
  @Post(":id/move")
  @HttpCode(200)
  @ApiZodBody(moveLeadBody)
  @ApiZodResponse(200, leadResponse)
  async move(
    @Param("id", idParam) id: string,
    @ZodBody(moveLeadBody) body: MoveLeadBody,
  ): Promise<LeadResponse> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      const result = await moveLead(tx, {
        leadId: id,
        toStageId: body.stageId,
        lostReasonId: body.lostReasonId ?? null,
        userId: v.userId,
      });
      if (result === "unknown_stage") {
        throw new BadRequestException({
          code: "invalid_stage",
          message: "This stage does not exist",
          details: { field: "stageId" },
        });
      }
      if (result === "lost_reason_required" || result === "unknown_lost_reason") {
        throw new BadRequestException({
          code: result === "lost_reason_required" ? "lost_reason_required" : "invalid_lost_reason",
          message: "Choose why the lead was lost",
          details: { field: "lostReasonId" },
        });
      }
      const [lead] = await findLeads(tx, { id });
      if (!lead) throw new Error("Moved lead is not readable");
      return toResponse(lead);
    });
  }

  @RequirePermissions("leads.read")
  @Get(":id/history")
  @ApiZodResponse(200, leadHistory)
  async history(@Param("id", idParam) id: string): Promise<z.infer<typeof leadHistory>> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      const events = await leadStageHistory(tx, id);
      return { items: events.map((e) => ({ ...e, at: e.at.toISOString() })) };
    });
  }

  /** Existing clients this lead may already be (same phone or e-mail), offered when converting it. */
  @RequirePermissions("leads.read", "clients.read")
  @Get(":id/matching-clients")
  @ApiZodResponse(200, matchingClients)
  async matchingClients(@Param("id", idParam) id: string): Promise<z.infer<typeof matchingClients>> {
    const ctx = requestContext.require();
    const seesAllClients = ctx.permissions?.has("clients.read_all") ?? false;
    return this.tdb.run(async (tx) => {
      const lead = await this.visible(tx, id);
      const found = new Map<string, { id: string; name: string; kind: "individual" | "company" }>();
      for (const q of [lead.phone, lead.email]) {
        if (!q) continue;
        const rows = await findClients(tx, {
          q,
          ...(seesAllClients ? {} : { visibleToOwner: this.viewer().userId }),
          limit: 10,
        });
        for (const c of rows) {
          if (c.phone === lead.phone || c.email === lead.email)
            found.set(c.id, { id: c.id, name: c.name, kind: c.kind });
        }
      }
      return { items: [...found.values()] };
    });
  }

  /**
   * Converts a won lead: a client (new, or an existing one), a property when the lead says where the place is, and a
   * project that carries the lead's budget, notes and history. One transaction: all of it or nothing. The lead stays
   * as it is and points at its project. A lead is converted once.
   */
  @RequirePermissions("leads.read", "leads.write", "clients.read", "clients.write", "projects.write")
  @AuditEntity({ type: "lead" })
  @Post(":id/convert")
  @HttpCode(200)
  @ApiZodBody(convertLeadBody)
  @ApiZodResponse(200, convertLeadResponse)
  async convert(
    @Param("id", idParam) id: string,
    @ZodBody(convertLeadBody) body: ConvertLeadBody,
  ): Promise<z.infer<typeof convertLeadResponse>> {
    const v = this.viewer();
    const ctx = requestContext.require();
    const tenantId = requestContext.requireTenant().id;
    const seesAllClients = ctx.permissions?.has("clients.read_all") ?? false;
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      if (body.clientId) {
        const [client] = await findClients(tx, {
          id: body.clientId,
          ...(seesAllClients ? {} : { visibleToOwner: v.userId }),
        });
        if (!client) {
          throw new BadRequestException({
            code: "invalid_client",
            message: "Choose a client you can see",
            details: { field: "clientId" },
          });
        }
      }
      const result = await convertLead(tx, {
        tenantId,
        leadId: id,
        userId: v.userId,
        projectName: body.projectName,
        ...(body.clientId ? { existingClientId: body.clientId } : {}),
        ...(body.clientKind ? { clientKind: body.clientKind } : {}),
      });
      if (!result.ok) {
        if (result.reason === "not_found")
          throw new NotFoundException({ code: "not_found", message: "Lead not found" });
        throw new ConflictException({
          code: result.reason === "not_won" ? "lead_not_won" : "already_converted",
          message:
            result.reason === "not_won"
              ? "Only a won lead can become a project. Move it to a won stage first."
              : "This lead has already become a project",
          ...(result.projectId ? { details: { projectId: result.projectId } } : {}),
        });
      }
      // The interceptor records the conversion on the lead; this names what it produced.
      await tx.audit_events.create({
        data: {
          tenant_id: tenantId,
          actor_user_id: v.userId,
          actor_kind: "user",
          action: "lead.converted",
          entity_type: "project",
          entity_id: result.projectId,
          after: { leadId: id, clientId: result.clientId, propertyId: result.propertyId },
          request_id: ctx.requestId,
          created_by: v.userId,
        },
      });
      return { id, projectId: result.projectId, clientId: result.clientId, propertyId: result.propertyId };
    });
  }

  /** Possible duplicates of this lead: same phone or same e-mail, anywhere in the workspace (Q23). */
  @RequirePermissions("leads.read")
  @Get(":id/duplicates")
  @ApiZodResponse(200, duplicateList)
  async duplicates(@Param("id", idParam) id: string): Promise<z.infer<typeof duplicateList>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      const found = await findDuplicateLeads(tx, id);
      return {
        items: found.map((d) => ({
          ...d,
          id: v.seesAll || d.owner?.userId === v.userId ? d.id : null,
          createdAt: d.createdAt.toISOString(),
        })),
      };
    });
  }

  /**
   * Merges another lead into this one. This lead keeps its stage, owner and whatever it already has; its gaps are
   * filled from the other, both sets of notes are kept, and the other's activities and history move here. The other
   * lead is then removed, which is why this needs `leads.delete`; what it was is kept in the audit log.
   */
  @RequirePermissions("leads.read", "leads.write", "leads.delete")
  @AuditEntity({ type: "lead" })
  @Post(":id/merge")
  @HttpCode(200)
  @ApiZodBody(mergeLeadBody)
  @ApiZodResponse(200, leadResponse)
  async merge(
    @Param("id", idParam) id: string,
    @ZodBody(mergeLeadBody) body: MergeLeadBody,
  ): Promise<LeadResponse> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    if (body.sourceId === id) {
      throw new ConflictException({ code: "same_lead", message: "A lead cannot be merged into itself" });
    }
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      await this.visible(tx, body.sourceId);
      const merged = await mergeLeads(tx, { targetId: id, sourceId: body.sourceId });
      if (merged.result !== "merged")
        throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      await tx.audit_events.create({
        data: {
          tenant_id: tenantId,
          actor_user_id: v.userId,
          actor_kind: "user",
          action: "lead.merged_into",
          entity_type: "lead",
          entity_id: body.sourceId,
          before: (merged.removed ?? {}) as never,
          after: { mergedInto: id },
          request_id: requestContext.require().requestId,
          created_by: v.userId,
        },
      });
      const [lead] = await findLeads(tx, { id });
      if (!lead) throw new Error("Merged lead is not readable");
      return toResponse(lead);
    });
  }

  @RequirePermissions("leads.read", "leads.delete")
  @AuditEntity({ type: "lead" })
  @Delete(":id")
  @HttpCode(200)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const lead = await this.visible(tx, id);
      if (lead.project) {
        throw new ConflictException({
          code: "lead_converted",
          message: "This lead became a project, so it is kept as the project's origin",
          details: { projectId: lead.project.id },
        });
      }
      await tx.leads.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }
}
