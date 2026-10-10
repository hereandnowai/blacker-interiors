import {
  BadRequestException,
  Controller,
  Delete,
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
  clientProperties,
  findClients,
  findProjects,
  projectMembers,
  setProjectAreas,
  type ProjectRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  createProjectBody,
  memberBody,
  projectDetail,
  projectListQuery,
  projectPage,
  updateProjectBody,
  type CreateProjectBody,
  type MemberBody,
  type ProjectDetail,
  type ProjectListQuery,
  type ProjectResponse,
  type UpdateProjectBody,
} from "./projects.dto.js";

const idParam = new ZodValidationPipe(z.uuid());

const toResponse = (p: ProjectRow): ProjectResponse => ({
  ...p,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

/**
 * Projects and their teams (PRD M2, Phase 1 S8). Record-level rule (P1-Q6): `projects.read` shows a user the projects
 * they are on; `projects.read_all` shows every project. A project the caller may not see is reported as not found.
 * Creating a project needs the client to be visible to the caller under the clients rule; whoever creates it leads
 * its team until someone else is named. Every mutation is audited by the interceptor in the same transaction.
 */
@ApiTags("projects")
@Controller("projects")
export class ProjectsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer(): { userId: string; seesAll: boolean; seesAllClients: boolean; seesClients: boolean } {
    const ctx = requestContext.require();
    return {
      userId: ctx.principal?.userId ?? "",
      seesAll: ctx.permissions?.has("projects.read_all") ?? false,
      seesClients: ctx.permissions?.has("clients.read") ?? false,
      seesAllClients: ctx.permissions?.has("clients.read_all") ?? false,
    };
  }

  private async visible(tx: TenantTx, id: string): Promise<ProjectRow> {
    const v = this.viewer();
    const [project] = await findProjects(tx, { id, ...(v.seesAll ? {} : { memberUserId: v.userId }) });
    if (!project) throw new NotFoundException({ code: "not_found", message: "Project not found" });
    return project;
  }

  private async detail(tx: TenantTx, id: string): Promise<ProjectDetail> {
    const [project] = await findProjects(tx, { id });
    if (!project) throw new Error("Saved project is not readable");
    return { ...toResponse(project), team: await projectMembers(tx, id) };
  }

  private invalid(field: string, code: string, message: string): never {
    throw new BadRequestException({ code, message, details: { field } });
  }

  /** The property must be one of the project's client's. */
  private async assertProperty(tx: TenantTx, clientId: string, propertyId: string): Promise<void> {
    const [property] = await clientProperties(tx, { id: propertyId });
    if (property?.clientId !== clientId) {
      this.invalid("propertyId", "invalid_property", "Choose one of this client's properties");
    }
  }

  private async assertMember(tx: TenantTx, userId: string): Promise<void> {
    const member = await tx.memberships.findFirst({
      where: { user_id: userId, status: "active" },
      select: { id: true },
    });
    if (!member) this.invalid("userId", "invalid_member", "Choose an active member of this workspace");
  }

  private async currency(tx: TenantTx): Promise<string> {
    const id = requestContext.requireTenant().id;
    const t = await tx.tenants.findUnique({ where: { id }, select: { base_currency: true } });
    return t?.base_currency.trim() ?? "";
  }

  @RequirePermissions("projects.read")
  @Get()
  @ApiZodResponse(200, projectPage)
  async list(
    @Query(new ZodValidationPipe(projectListQuery)) q: ProjectListQuery,
  ): Promise<z.infer<typeof projectPage>> {
    const v = this.viewer();
    let cursor: { at: Date; id: string } | undefined;
    if (q.cursor) {
      const [at, id] = Buffer.from(q.cursor, "base64url").toString("utf8").split("|");
      cursor = { at: new Date(at ?? ""), id: id ?? "" };
      if (Number.isNaN(cursor.at.getTime()) || !z.uuid().safeParse(cursor.id).success) {
        throw new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });
      }
    }
    const rows = await this.tdb.run((tx) =>
      findProjects(tx, {
        ...(v.seesAll ? {} : { memberUserId: v.userId }),
        ...(q.q ? { q: q.q } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.clientId ? { clientId: q.clientId } : {}),
        ...(cursor ? { cursor } : {}),
        limit: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toResponse),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString("base64url")
          : null,
    };
  }

  @RequirePermissions("projects.read")
  @Get(":id")
  @ApiZodResponse(200, projectDetail)
  get(@Param("id", idParam) id: string): Promise<ProjectDetail> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      return this.detail(tx, id);
    });
  }

  @RequirePermissions("projects.read", "projects.write", "clients.read")
  @AuditEntity({ type: "project" })
  @Post()
  @ApiZodBody(createProjectBody)
  @ApiZodResponse(201, projectDetail, "Created")
  async create(@ZodBody(createProjectBody) body: CreateProjectBody): Promise<ProjectDetail> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const [client] = await findClients(tx, {
        id: body.clientId,
        ...(v.seesAllClients ? {} : { visibleToOwner: v.userId }),
      });
      if (!client) this.invalid("clientId", "invalid_client", "Choose a client you can see");
      if (body.propertyId) await this.assertProperty(tx, body.clientId, body.propertyId);
      const hasBudget = body.budgetMinMinor != null || body.budgetMaxMinor != null;
      const row = await tx.projects.create({
        data: {
          tenant_id: tenantId,
          name: body.name,
          client_id: body.clientId,
          property_id: body.propertyId ?? null,
          status: body.status,
          budget_min_minor: body.budgetMinMinor ?? null,
          budget_max_minor: body.budgetMaxMinor ?? null,
          budget_currency: hasBudget ? await this.currency(tx) : null,
          style_preferences: body.stylePreferences,
          scope: body.scope ?? null,
          created_by: v.userId,
        },
        select: { id: true },
      });
      await setProjectAreas(tx, row.id, {
        ...(body.carpetArea != null ? { carpetArea: body.carpetArea } : {}),
        ...(body.builtUpArea != null ? { builtUpArea: body.builtUpArea } : {}),
      });
      await tx.project_members.create({
        data: {
          tenant_id: tenantId,
          project_id: row.id,
          user_id: v.userId,
          role: "lead",
          created_by: v.userId,
        },
        select: { id: true },
      });
      return this.detail(tx, row.id);
    });
  }

  @RequirePermissions("projects.read", "projects.write")
  @AuditEntity({ type: "project" })
  @Patch(":id")
  @ApiZodBody(updateProjectBody)
  @ApiZodResponse(200, projectDetail)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateProjectBody) body: UpdateProjectBody,
  ): Promise<ProjectDetail> {
    return this.tdb.run(async (tx) => {
      const current = await this.visible(tx, id);
      if (body.propertyId) await this.assertProperty(tx, current.client.id, body.propertyId);
      const min = body.budgetMinMinor === undefined ? current.budgetMinMinor : body.budgetMinMinor;
      const max = body.budgetMaxMinor === undefined ? current.budgetMaxMinor : body.budgetMaxMinor;
      if (min != null && max != null && min > max) {
        this.invalid(
          "budgetMinMinor",
          "validation_failed",
          "The minimum budget must not be above the maximum",
        );
      }
      const touchesBudget = body.budgetMinMinor !== undefined || body.budgetMaxMinor !== undefined;
      await tx.projects.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.propertyId !== undefined ? { property_id: body.propertyId } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.budgetMinMinor !== undefined ? { budget_min_minor: body.budgetMinMinor } : {}),
          ...(body.budgetMaxMinor !== undefined ? { budget_max_minor: body.budgetMaxMinor } : {}),
          ...(touchesBudget
            ? {
                budget_currency:
                  min != null || max != null ? (current.budgetCurrency ?? (await this.currency(tx))) : null,
              }
            : {}),
          ...(body.stylePreferences !== undefined ? { style_preferences: body.stylePreferences } : {}),
          ...(body.scope !== undefined ? { scope: body.scope } : {}),
        },
        select: { id: true },
      });
      await setProjectAreas(tx, id, {
        ...(body.carpetArea !== undefined ? { carpetArea: body.carpetArea } : {}),
        ...(body.builtUpArea !== undefined ? { builtUpArea: body.builtUpArea } : {}),
      });
      return this.detail(tx, id);
    });
  }

  @RequirePermissions("projects.read", "projects.delete")
  @AuditEntity({ type: "project" })
  @Delete(":id")
  @HttpCode(200)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      await tx.projects.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }

  /**
   * Puts someone on the project, or changes their role on it. A project has one lead at most: naming a new lead makes
   * the previous one an ordinary member.
   */
  @RequirePermissions("projects.read", "projects.write")
  @AuditEntity({ type: "project" })
  @Post(":id/members")
  @HttpCode(200)
  @ApiZodBody(memberBody)
  @ApiZodResponse(200, projectDetail)
  async setMember(
    @Param("id", idParam) id: string,
    @ZodBody(memberBody) body: MemberBody,
  ): Promise<ProjectDetail> {
    const tenantId = requestContext.requireTenant().id;
    const by = this.viewer().userId;
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      await this.assertMember(tx, body.userId);
      if (body.role === "lead") {
        await tx.project_members.updateMany({
          where: { project_id: id, role: "lead" },
          data: { role: "member" },
        });
      }
      await tx.project_members.upsert({
        where: {
          tenant_id_project_id_user_id: { tenant_id: tenantId, project_id: id, user_id: body.userId },
        },
        update: { role: body.role },
        create: {
          tenant_id: tenantId,
          project_id: id,
          user_id: body.userId,
          role: body.role,
          created_by: by,
        },
        select: { id: true },
      });
      return this.detail(tx, id);
    });
  }

  @RequirePermissions("projects.read", "projects.write")
  @AuditEntity({ type: "project" })
  @Delete(":id/members/:userId")
  @HttpCode(200)
  @ApiZodResponse(200, projectDetail)
  async removeMember(
    @Param("id", idParam) id: string,
    @Param("userId", idParam) userId: string,
  ): Promise<ProjectDetail> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      const removed = await tx.project_members.deleteMany({ where: { project_id: id, user_id: userId } });
      if (removed.count === 0)
        throw new NotFoundException({ code: "not_found", message: "Not on this project" });
      return this.detail(tx, id);
    });
  }
}
