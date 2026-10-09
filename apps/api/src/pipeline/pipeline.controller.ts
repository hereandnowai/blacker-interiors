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
  Patch,
  Post,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { LEAD_STATUSES } from "@designos/config";
import { getPipeline, type TenantTx } from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());
const stageName = z.string().trim().min(1).max(60);
const reasonName = z.string().trim().min(1).max(80);

const createStageBody = z.object({ name: stageName }).strict();
const updateStageBody = z
  .object({
    /** `null` goes back to the built-in, translated label (only for the stages a workspace starts with). */
    name: stageName.nullable().optional(),
    /** Swaps the stage with its neighbour on the board. */
    move: z.enum(["up", "down"]).optional(),
  })
  .strict()
  .refine((b) => b.name !== undefined || b.move !== undefined, { message: "Nothing to change" });
const createReasonBody = z.object({ name: reasonName }).strict();
const updateReasonBody = z
  .object({ name: reasonName.nullable().optional(), active: z.boolean().optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.active !== undefined, { message: "Nothing to change" });

const pipelineResponse = z.object({
  stages: z.array(
    z.object({
      id: z.uuid(),
      key: z.string().nullable(),
      name: z.string().nullable(),
      kind: z.enum(LEAD_STATUSES),
      position: z.number().int(),
      leads: z.number().int(),
    }),
  ),
  lostReasons: z.array(
    z.object({ id: z.uuid(), key: z.string().nullable(), name: z.string().nullable(), active: z.boolean() }),
  ),
});

/**
 * The lead pipeline of a workspace (PRD M1, Phase 1 S3): reading it needs `leads.read` (counts cover only the leads the
 * caller may see); changing stages and lost reasons needs `pipeline.manage`. A stage with leads or history cannot be
 * removed, and a workspace always keeps at least one open, one won and one lost stage.
 */
@ApiTags("pipeline")
@Controller("pipeline")
export class PipelineController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private read(tx: TenantTx): Promise<z.infer<typeof pipelineResponse>> {
    const ctx = requestContext.require();
    const seesAll = ctx.permissions?.has("leads.read_all") ?? false;
    return getPipeline(
      tx,
      requestContext.requireTenant().id,
      seesAll ? undefined : (ctx.principal?.userId ?? ""),
    );
  }

  @RequirePermissions("leads.read")
  @Get()
  @ApiZodResponse(200, pipelineResponse)
  get(): Promise<z.infer<typeof pipelineResponse>> {
    return this.tdb.run((tx) => this.read(tx));
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "pipeline_stage" })
  @Post("stages")
  @ApiZodBody(createStageBody)
  async createStage(
    @ZodBody(createStageBody) body: z.infer<typeof createStageBody>,
  ): Promise<{ id: string }> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await getPipeline(tx, tenantId);
      // A new stage is an open one, placed after the last open stage so that Won and Lost stay at the end.
      const lastOpen = await tx.pipeline_stages.findFirst({
        where: { kind: "open" },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      const position = (lastOpen?.position ?? -1) + 1;
      await tx.pipeline_stages.updateMany({
        where: { position: { gte: position } },
        data: { position: { increment: 1 } },
      });
      return tx.pipeline_stages.create({
        data: { tenant_id: tenantId, name: body.name, kind: "open", position, created_by: userId },
        select: { id: true },
      });
    });
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "pipeline_stage" })
  @Patch("stages/:id")
  @ApiZodBody(updateStageBody)
  async updateStage(
    @Param("id", idParam) id: string,
    @ZodBody(updateStageBody) body: z.infer<typeof updateStageBody>,
  ): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const stage = await tx.pipeline_stages.findUnique({
        where: { id },
        select: { id: true, key: true, position: true },
      });
      if (!stage) throw new NotFoundException({ code: "not_found", message: "Stage not found" });
      if (body.name === null && !stage.key) {
        throw new BadRequestException({
          code: "validation_failed",
          message: "A stage you added needs a name",
          details: { field: "name" },
        });
      }
      if (body.name !== undefined)
        await tx.pipeline_stages.update({ where: { id }, data: { name: body.name }, select: { id: true } });
      if (body.move) {
        const neighbour = await tx.pipeline_stages.findFirst({
          where: { position: body.move === "up" ? { lt: stage.position } : { gt: stage.position } },
          orderBy: { position: body.move === "up" ? "desc" : "asc" },
          select: { id: true, position: true },
        });
        if (neighbour) {
          // The unique (tenant, position) constraint is deferred, so the two rows may hold the same value mid-swap.
          await tx.pipeline_stages.update({
            where: { id: stage.id },
            data: { position: neighbour.position },
            select: { id: true },
          });
          await tx.pipeline_stages.update({
            where: { id: neighbour.id },
            data: { position: stage.position },
            select: { id: true },
          });
        }
      }
      return { id };
    });
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "pipeline_stage" })
  @Delete("stages/:id")
  @HttpCode(200)
  async deleteStage(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const stage = await tx.pipeline_stages.findUnique({ where: { id }, select: { id: true, kind: true } });
      if (!stage) throw new NotFoundException({ code: "not_found", message: "Stage not found" });
      const sameKind = await tx.pipeline_stages.count({ where: { kind: stage.kind } });
      if (sameKind <= 1) {
        throw new ConflictException({
          code: "last_stage_of_kind",
          message: "A pipeline needs at least one open, one won and one lost stage",
        });
      }
      const leads = await tx.leads.count({ where: { stage_id: id } });
      const history = await tx.lead_stage_events.count({
        where: { OR: [{ from_stage_id: id }, { to_stage_id: id }] },
      });
      if (leads > 0 || history > 0) {
        throw new ConflictException({
          code: "stage_in_use",
          message: "This stage has leads or history. Move the leads to another stage first.",
          details: { leads, history },
        });
      }
      await tx.pipeline_stages.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "lost_reason" })
  @Post("lost-reasons")
  @ApiZodBody(createReasonBody)
  async createReason(
    @ZodBody(createReasonBody) body: z.infer<typeof createReasonBody>,
  ): Promise<{ id: string }> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await getPipeline(tx, tenantId);
      const last = await tx.lost_reasons.findFirst({
        orderBy: { position: "desc" },
        select: { position: true },
      });
      return tx.lost_reasons.create({
        data: {
          tenant_id: tenantId,
          name: body.name,
          position: (last?.position ?? -1) + 1,
          created_by: userId,
        },
        select: { id: true },
      });
    });
  }

  /** Retiring a reason (`active: false`) keeps it on the leads that already carry it; it is just no longer offered. */
  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "lost_reason" })
  @Patch("lost-reasons/:id")
  @ApiZodBody(updateReasonBody)
  async updateReason(
    @Param("id", idParam) id: string,
    @ZodBody(updateReasonBody) body: z.infer<typeof updateReasonBody>,
  ): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const reason = await tx.lost_reasons.findUnique({ where: { id }, select: { id: true, key: true } });
      if (!reason) throw new NotFoundException({ code: "not_found", message: "Lost reason not found" });
      if (body.name === null && !reason.key) {
        throw new BadRequestException({
          code: "validation_failed",
          message: "A reason you added needs a name",
          details: { field: "name" },
        });
      }
      await tx.lost_reasons.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        },
        select: { id: true },
      });
      return { id };
    });
  }
}
