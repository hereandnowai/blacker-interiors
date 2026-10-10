import { Controller, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { exportRangeSchema } from "@designos/config";
import { exportDocuments, exportPayments } from "@designos/db";
import type { Response } from "express";
import type { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { readBillingSettings } from "./billing-settings.controller.js";
import { documentsCsv, paymentsCsv, tallyXml } from "./exports.js";

type Range = z.infer<typeof exportRangeSchema>;
const range = new ZodValidationPipe(exportRangeSchema);

/**
 * The accountant's exports (PRD M10: accounting export; Phase 4 S7): tax invoices and credit notes as CSV and as
 * Tally vouchers, and payments as CSV, for a range of days of a year at most. For whoever bills
 * (`invoices.write`), and only of the projects they can see. A file holds 5,000 documents at most; a range that
 * has more is asked for in parts.
 */
@ApiTags("billing")
@Controller("exports")
export class ExportsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  /** The range, with the record-level rule for someone who only sees the projects they are on. */
  private scope(q: Range): { from: string; to: string; memberUserId?: string } {
    const ctx = requestContext.require();
    const all = ctx.permissions?.has("projects.read_all") ?? false;
    const userId = ctx.principal?.userId;
    return { from: q.from, to: q.to, ...(all || !userId ? {} : { memberUserId: userId }) };
  }

  private send(res: Response, type: string, name: string, q: Range): void {
    res.setHeader("Content-Type", type);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${name}-${q.from}-to-${q.to}.${type.includes("xml") ? "xml" : "csv"}"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
  }

  @RequirePermissions("invoices.write")
  @Get("invoices.csv")
  @ApiProduces("text/csv")
  @ApiResponse({ status: 200, description: "Tax invoices and credit notes dated within the range" })
  async invoices(@Query(range) q: Range, @Res({ passthrough: true }) res: Response): Promise<string> {
    const docs = await this.tdb.run((tx) => exportDocuments(tx, this.scope(q)));
    this.send(res, "text/csv; charset=utf-8", "invoices", q);
    return documentsCsv(docs);
  }

  @RequirePermissions("invoices.write")
  @Get("payments.csv")
  @ApiProduces("text/csv")
  @ApiResponse({ status: 200, description: "Payments that arrived within the range" })
  async payments(@Query(range) q: Range, @Res({ passthrough: true }) res: Response): Promise<string> {
    const payments = await this.tdb.run((tx) => exportPayments(tx, this.scope(q)));
    this.send(res, "text/csv; charset=utf-8", "payments", q);
    return paymentsCsv(payments);
  }

  @RequirePermissions("invoices.write")
  @Get("tally.xml")
  @ApiProduces("application/xml")
  @ApiResponse({ status: 200, description: "Tax invoices and credit notes as Tally vouchers to import" })
  async tally(@Query(range) q: Range, @Res({ passthrough: true }) res: Response): Promise<string> {
    const { docs, ledgers } = await this.tdb.run(async (tx) => ({
      docs: await exportDocuments(tx, this.scope(q)),
      ledgers: (await readBillingSettings(tx)).ledgers,
    }));
    this.send(res, "application/xml; charset=utf-8", "tally-vouchers", q);
    return tallyXml(docs, ledgers);
  }
}
