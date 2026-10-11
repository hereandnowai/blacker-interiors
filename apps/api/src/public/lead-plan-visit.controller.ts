import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { INTAKE_ROOM_SOURCES } from "@designos/config";
import {
  findLeads,
  findPlanIntakeOfLead,
  findPlanReadings,
  type PlanIntakeRow,
  type TenantTx,
} from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { PrintedDocuments, printedFileName } from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());
const range = z.object({ from: z.number().int(), to: z.number().int() });

const visitView = z.object({
  id: z.uuid(),
  finishedAt: z.iso.datetime(),
  /** The language the visitor used, which is the language of their proposal. */
  locale: z.string(),
  style: z.string().nullable(),
  budgetTier: z.string().nullable(),
  /** `ai`: read from their plan and confirmed by the visitor. `typed`: typed by the visitor. */
  roomsFrom: z.enum(INTAKE_ROOM_SOURCES).nullable(),
  /** The rooms as the visitor settled them, with the range each was shown at (none: "after a site visit"). */
  rooms: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      width: z.string(),
      length: z.string(),
      range: range.nullable(),
    }),
  ),
  currency: z.string(),
  /** The range the visitor was shown, in minor units, exactly as it was kept. Never worked out again here. */
  total: range.nullable(),
  proposal: z.enum(["pending", "ready", "failed"]).nullable(),
  /** Whether the plan the visitor sent is kept: the part of it they chose to keep. */
  picture: z.boolean(),
  /** Set when a plan was sent but not read by AI: `needs_a_person` when its covering was unsure, or the reason. */
  notRead: z.string().nullable(),
});
type VisitView = z.infer<typeof visitView>;

interface KeptBudget {
  currency?: string;
  total?: { from: number; to: number } | null;
  lines?: { key: string; from: number; to: number }[];
}

/**
 * What a visitor sent on the workspace's plan page, for the person who calls them back (Phase 3 S14): the rooms
 * as they settled them, the look and budget they chose, the range they were shown, their proposal, and the plan
 * itself. Read-only, and only for someone who may see the lead. The amounts are the ones kept when the visit
 * ended; nothing is priced again here.
 */
@ApiTags("leads")
@Controller("leads")
export class LeadPlanVisitController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  /** The lead's visit, if the caller may see the lead and it came from the plan page. */
  private async visit(tx: TenantTx, leadId: string): Promise<PlanIntakeRow | null> {
    const ctx = requestContext.require();
    const seesAll = ctx.permissions?.has("leads.read_all") ?? false;
    const [lead] = await findLeads(tx, {
      id: leadId,
      ...(seesAll ? {} : { visibleToOwner: ctx.principal?.userId ?? "" }),
    });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    return findPlanIntakeOfLead(tx, leadId);
  }

  @RequirePermissions("leads.read")
  @Get(":id/plan-visit")
  @ApiZodResponse(200, z.object({ visit: visitView.nullable() }))
  get(@Param("id", idParam) id: string): Promise<{ visit: VisitView | null }> {
    return this.tdb.run(async (tx) => {
      const row = await this.visit(tx, id);
      if (!row?.finishedAt) return { visit: null };
      const [reading] = row.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
      const budget = (row.budget ?? {}) as KeptBudget;
      const lines = new Map((budget.lines ?? []).map((l) => [l.key, { from: l.from, to: l.to }]));
      const document = row.documentId
        ? await this.printed.find(tx, "indicative_deck", row.id, row.documentId)
        : null;
      const notRead =
        !reading || row.roomsFrom === "ai"
          ? null
          : reading.status === "review"
            ? "needs_a_person"
            : reading.status === "by_hand" || reading.status === "failed"
              ? (reading.reason ?? "failed")
              : null;
      return {
        visit: {
          id: row.id,
          finishedAt: row.finishedAt.toISOString(),
          locale: row.locale,
          style: row.style,
          budgetTier: row.budgetTier,
          roomsFrom: row.roomsFrom,
          rooms: (row.rooms ?? []).map((room, i) => ({ ...room, range: lines.get(String(i)) ?? null })),
          currency: budget.currency ?? "",
          total: budget.total ?? null,
          proposal: document ? document.status : null,
          picture: Boolean(reading?.preparedKey),
          notRead,
        },
      };
    });
  }

  /** The visitor's proposal, as they got it. */
  @RequirePermissions("leads.read")
  @Get(":id/plan-visit/proposal")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The indicative proposal the visitor got" })
  async proposal(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const document = await this.tdb.run(async (tx) => {
      const row = await this.visit(tx, id);
      if (!row?.documentId) throw new NotFoundException({ code: "not_found", message: "Proposal not found" });
      return this.printed.find(tx, "indicative_deck", row.id, row.documentId);
    });
    return this.printed.send(
      res,
      document,
      printedFileName("indicative-proposal", document.locale, "proposal"),
    );
  }

  /**
   * The plan the visitor sent: the part they chose to keep, turned upright, as our server worked on it. This is
   * the firm's own enquiry, so it is shown as it is, not the covered copy.
   */
  @RequirePermissions("leads.read")
  @Get(":id/plan-visit/picture")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The plan the visitor sent" })
  async picture(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const key = await this.tdb.run(async (tx) => {
      const row = await this.visit(tx, id);
      const [reading] = row?.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
      return reading?.preparedKey ?? null;
    });
    const missing = new NotFoundException({ code: "not_found", message: "Picture not found" });
    if (!key) throw missing;
    const file = await this.storage.get(key).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file) throw missing;
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }
}
