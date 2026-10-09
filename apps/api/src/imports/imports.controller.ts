import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { LEAD_PROPERTY_TYPES, LEAD_SOURCES } from "@designos/config";
import {
  createLeadImport,
  leadImportRows,
  listLeadImports,
  queueLeadImport,
  type LeadImportSummary,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { JOB_QUEUE } from "../tokens.js";
import type { JobQueue } from "./job-queue.js";
import { IMPORT_LIMITS, LEAD_CSV_TEMPLATE, parseLeadCsv } from "./lead-csv.js";

const idParam = new ZodValidationPipe(z.uuid());
const uploadBody = z
  .object({
    filename: z.string().trim().min(1).max(200),
    /** The file's text. At most 1 MB and 5,000 rows. */
    content: z
      .string()
      .min(1)
      .max(IMPORT_LIMITS.bytes + 1),
  })
  .strict();

const summary = z.object({
  id: z.uuid(),
  filename: z.string(),
  status: z.enum(["preview", "queued", "running", "done", "failed"]),
  totalRows: z.number().int(),
  validRows: z.number().int(),
  processedRows: z.number().int(),
  createdCount: z.number().int(),
  ignoredColumns: z.array(z.string()),
  failure: z.string().nullable(),
  by: z.object({ name: z.string().nullable(), email: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
const row = z.object({
  /** Row number as in the spreadsheet (the header is row 1). */
  line: z.number().int(),
  /** The lead as it will be created; null for a row with errors. Money in minor units, phone in E.164. */
  lead: z
    .object({
      name: z.string(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      source: z.enum(LEAD_SOURCES),
      propertyType: z.enum(LEAD_PROPERTY_TYPES).nullable(),
      configuration: z.string().nullable(),
      locality: z.string().nullable(),
      city: z.string().nullable(),
      budgetMinMinor: z.number().int().nullable(),
      budgetMaxMinor: z.number().int().nullable(),
      notes: z.string().nullable(),
    })
    .nullable(),
  errors: z.array(z.string()),
  raw: z.record(z.string(), z.string()).optional(),
});
const detail = summary.extend({
  /** The first rows of the file, as they will be imported. */
  preview: z.array(row),
  /** Rows that will be skipped, with what is wrong with each (the first 500). */
  errorRows: z.array(row),
});
const list = z.object({ items: z.array(summary), template: z.string() });

const toSummary = (s: LeadImportSummary): z.infer<typeof summary> => ({
  ...s,
  createdAt: s.createdAt.toISOString(),
  finishedAt: s.finishedAt?.toISOString() ?? null,
});

/**
 * CSV import of leads (PRD M1 "CSV import"). Uploading a file only checks it and shows a preview: every row is either
 * ready or listed with what is wrong. Starting the import hands it to the worker, which creates the leads; rows with
 * errors are skipped and stay in the report. For people who hand out leads (`leads.assign`), since imported leads are
 * assigned by the workspace's rules.
 */
@ApiTags("lead-imports")
@Controller("lead-imports")
export class ImportsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  private async read(tx: TenantTx, id: string): Promise<z.infer<typeof detail>> {
    const [found] = await listLeadImports(tx, id);
    if (!found) throw new NotFoundException({ code: "not_found", message: "Import not found" });
    const rows = await leadImportRows(tx, id, { preview: 20, errors: 500 });
    return { ...toSummary(found), preview: rows.preview, errorRows: rows.errors };
  }

  @RequirePermissions("leads.write", "leads.assign")
  @Get()
  @ApiZodResponse(200, list)
  async list(): Promise<z.infer<typeof list>> {
    const items = await this.tdb.run((tx) => listLeadImports(tx));
    return { items: items.map(toSummary), template: LEAD_CSV_TEMPLATE };
  }

  @RequirePermissions("leads.write", "leads.assign")
  @Get(":id")
  @ApiZodResponse(200, detail)
  get(@Param("id", idParam) id: string): Promise<z.infer<typeof detail>> {
    return this.tdb.run((tx) => this.read(tx, id));
  }

  @RequirePermissions("leads.write", "leads.assign")
  @AuditEntity({ type: "lead_import" })
  @Post()
  @ApiZodBody(uploadBody)
  @ApiZodResponse(201, detail, "Checked and stored as a preview")
  async upload(@ZodBody(uploadBody) body: z.infer<typeof uploadBody>): Promise<z.infer<typeof detail>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { region: true, base_currency: true },
      });
      const parsed = parseLeadCsv(body.content, {
        region: tenant?.region.trim() ?? "",
        currency: tenant?.base_currency.trim() ?? "",
      });
      if (!parsed.ok) {
        throw new BadRequestException({
          code: `import_${parsed.reason}`,
          message: "This file cannot be imported",
          details: { reason: parsed.reason, maxRows: IMPORT_LIMITS.rows, maxBytes: IMPORT_LIMITS.bytes },
        });
      }
      const id = await createLeadImport(tx, {
        tenantId,
        filename: body.filename,
        rows: parsed.rows,
        ignoredColumns: parsed.ignoredColumns,
        userId,
      });
      return this.read(tx, id);
    });
  }

  /** Hands a previewed import to the worker. It can be started once, and only if it has a row to import. */
  @RequirePermissions("leads.write", "leads.assign")
  @AuditEntity({ type: "lead_import" })
  @Post(":id/start")
  @HttpCode(200)
  @ApiZodResponse(200, detail)
  async start(@Param("id", idParam) id: string): Promise<z.infer<typeof detail>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const before = await this.read(tx, id);
      if (!(await queueLeadImport(tx, id))) {
        throw new ConflictException({
          code: before.validRows === 0 ? "nothing_to_import" : "already_started",
          message:
            before.validRows === 0
              ? "No row of this file can be imported"
              : "This import was already started",
        });
      }
      try {
        // Inside the transaction: if the queue cannot take the job, the import stays a preview and can be retried.
        await this.queue.enqueue("lead-import", { tenantId, importId: id });
      } catch {
        throw new ServiceUnavailableException({
          code: "queue_unavailable",
          message: "The import could not be started right now. Please try again in a moment.",
        });
      }
      return this.read(tx, id);
    });
  }
}
