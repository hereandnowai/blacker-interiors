import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { money, stockCost } from "@designos/calc";
import {
  CATALOG_CATEGORIES,
  createStockLocationSchema,
  QUANTITY_UNITS,
  reorderLevelSchema,
  STOCK_LOCATION_KINDS,
  STOCK_MOVEMENT_KINDS,
  stockMovementSchema,
  stockTransferSchema,
  updateStockLocationSchema,
  type StockMovementInput,
  type StockTransferInput,
} from "@designos/config";
import {
  createStore,
  ensureSite,
  findStockLocations,
  findProductionOrders,
  findStockMovements,
  recordStockMovement,
  setReorderLevel,
  stockCostLedger,
  stockOnHand,
  stockTotals,
  transferStock,
  updateStockLocation,
  type StockLocationRow,
  type StockRefusal,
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

const locationView = z.object({
  id: z.uuid(),
  /** A store's own name; a site is called by its project's name. */
  name: z.string(),
  kind: z.enum(STOCK_LOCATION_KINDS),
  projectId: z.uuid().nullable(),
  active: z.boolean(),
});
const locationList = z.object({ items: z.array(locationView) });

const itemFields = {
  catalogItemId: z.uuid(),
  itemName: z.string(),
  itemCode: z.string().nullable(),
  itemCategory: z.enum(CATALOG_CATEGORIES),
  /** The unit the item is counted in. */
  itemUnit: z.enum(QUANTITY_UNITS),
};
const placeView = z.object({
  locationId: z.uuid(),
  locationName: z.string(),
  locationKind: z.enum(STOCK_LOCATION_KINDS),
  /** In the item's unit, with up to three decimals. */
  quantity: z.string(),
});
const stockRow = z.object({
  ...itemFields,
  /** What is on hand over all places together. */
  quantity: z.string(),
  /** The level at or below which the item is running low; null when none is set. */
  reorderLevel: z.string().nullable(),
  low: z.boolean(),
  /** Where it is; a place that holds nothing of it is left out. */
  places: z.array(placeView),
});
const stockList = z.object({ items: z.array(stockRow) });
/** `low=true` lists only what is at or below its level; `locationId` only what one place holds. */
const stockQuery = z.object({
  q: z.string().trim().max(100).optional(),
  low: z.enum(["true", "false"]).optional(),
  locationId: z.uuid().optional(),
});

const movementView = z.object({
  id: z.uuid(),
  kind: z.enum(STOCK_MOVEMENT_KINDS),
  /** Signed: more than nothing came in, less went out. */
  quantity: z.string(),
  movedOn: z.iso.date(),
  catalogItemId: z.uuid(),
  itemName: z.string(),
  itemUnit: z.enum(QUANTITY_UNITS),
  locationId: z.uuid(),
  locationName: z.string(),
  projectId: z.uuid().nullable(),
  projectName: z.string().nullable(),
  transferId: z.uuid().nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdBy: z.string().nullable(),
});
const movementList = z.object({ items: z.array(movementView) });
const movementQuery = z.object({
  catalogItemId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
const itemStock = stockRow.extend({
  /** "Today" on the workspace's calendar: the day a new movement is dated unless another is given. */
  today: z.iso.date(),
  movements: z.array(movementView),
  /**
   * What one unit costs, for those who see what things cost (`vendors.read`): what it was last bought at and the
   * moving average, in minor units. Null for anyone else, and until something has come in at a price.
   */
  cost: z
    .object({ currency: z.string().length(3), lastMinor: z.number().int(), averageMinor: z.number().int() })
    .nullable(),
});
const moved = z.object({ id: z.uuid() });
const transferred = z.object({ transferId: z.uuid() });

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

const REFUSALS: Record<StockRefusal, { status: 404 | 409; message: string }> = {
  no_location: { status: 404, message: "There is no such place" },
  no_item: { status: 404, message: "The catalogue has no such item" },
  no_project: { status: 404, message: "There is no such project" },
  location_off: { status: 409, message: "This place is switched off" },
  not_enough: { status: 409, message: "The place does not hold that much of the item" },
};

/**
 * Stock (PRD M11, Phase 5 S2): where materials are kept, what is on hand, and every movement. `stock.read` shows
 * it; `stock.manage` moves it. What is on hand is the exact sum of the ledger, which the database adds up; a
 * movement that would take a place below nothing is refused. Every mutation is audited by the interceptor in the
 * same transaction.
 */
@ApiTags("procurement")
@Controller("stock")
export class StockController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private who(): { tenantId: string; userId: string | null } {
    return {
      tenantId: requestContext.requireTenant().id,
      userId: requestContext.require().principal?.userId ?? null,
    };
  }

  /** "Today" on the workspace's calendar. */
  private async today(tx: TenantTx): Promise<string> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.who().tenantId },
      select: { timezone: true },
    });
    return new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(new Date());
  }

  private refuse(why: StockRefusal): never {
    const { status, message } = REFUSALS[why];
    if (status === 404) throw new NotFoundException({ code: why, message });
    throw new ConflictException({ code: why, message });
  }

  /** The day of a movement: today unless given, and never a day to come. */
  private async day(tx: TenantTx, given: string | undefined): Promise<string> {
    const today = await this.today(tx);
    if (given && given > today) {
      throw new ConflictException({
        code: "moved_in_future",
        message: "A movement cannot be dated on a day to come",
      });
    }
    return given ?? today;
  }

  /** A place by its id, or the site of a project, which is made when it is first used. */
  private async place(
    tx: TenantTx,
    o: { locationId?: string | undefined; siteOfProjectId?: string | undefined },
  ): Promise<string> {
    if (o.locationId) return o.locationId;
    const site = await ensureSite(tx, { ...this.who(), projectId: o.siteOfProjectId ?? "" });
    if (!site) this.refuse("no_project");
    return site;
  }

  /** Items with their totals and the places that hold them. */
  private async rows(
    tx: TenantTx,
    filter: { q?: string; lowOnly?: boolean; catalogItemId?: string; locationId?: string },
  ): Promise<z.infer<typeof stockRow>[]> {
    const totals = await stockTotals(tx, {
      ...(filter.q ? { q: filter.q } : {}),
      ...(filter.lowOnly ? { lowOnly: true } : {}),
      ...(filter.catalogItemId ? { catalogItemId: filter.catalogItemId } : {}),
    });
    const held = await stockOnHand(tx, {
      ...(filter.q ? { q: filter.q } : {}),
      ...(filter.catalogItemId ? { catalogItemId: filter.catalogItemId } : {}),
    });
    const rows = totals.map((total) => ({
      ...total,
      places: held
        .filter((h) => h.catalogItemId === total.catalogItemId)
        .map((h) => ({
          locationId: h.locationId,
          locationName: h.locationName,
          locationKind: h.locationKind,
          quantity: h.quantity,
        })),
    }));
    return filter.locationId
      ? rows.filter((row) => row.places.some((place) => place.locationId === filter.locationId))
      : rows;
  }

  private async movements(
    tx: TenantTx,
    filter: Parameters<typeof findStockMovements>[1],
  ): Promise<z.infer<typeof movementView>[]> {
    const rows = await findStockMovements(tx, filter);
    const people = rows.map((r) => r.createdBy).filter((id): id is string => id !== null);
    const names = new Map(
      people.length === 0
        ? []
        : (
            await tx.memberships.findMany({
              where: { user_id: { in: people } },
              select: { user_id: true, users: { select: { display_name: true, email: true } } },
            })
          ).map((m) => [m.user_id, m.users.display_name ?? m.users.email]),
    );
    return rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdBy === null ? null : (names.get(r.createdBy) ?? null),
    }));
  }

  /** What one unit of an item costs, worked out by the engine from the item's ledger. */
  private async cost(
    tx: TenantTx,
    itemId: string,
  ): Promise<{ currency: string; lastMinor: number; averageMinor: number } | null> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.who().tenantId },
      select: { base_currency: true },
    });
    const currency = tenant?.base_currency.trim() ?? "";
    // Only what came in at a price in the workspace's own currency moves the cost.
    const ledger = (await stockCostLedger(tx, itemId)).map((m) => ({
      quantity: m.quantity,
      unitCost:
        m.unitCostMinor !== null && m.currency === currency ? money(BigInt(m.unitCostMinor), currency) : null,
    }));
    const cost = stockCost(ledger, currency);
    return cost
      ? { currency, lastMinor: Number(cost.last.minor), averageMinor: Number(cost.average.minor) }
      : null;
  }

  @RequirePermissions("stock.read")
  @Get("locations")
  @ApiZodResponse(200, locationList)
  async locations(): Promise<z.infer<typeof locationList>> {
    return { items: await this.tdb.run((tx) => findStockLocations(tx)) };
  }

  /** Adds a store. The site of a project is not added here: it appears with the first movement to it. */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "stock_location" })
  @Post("locations")
  @ApiZodBody(createStockLocationSchema)
  @ApiZodResponse(201, locationView, "Created")
  async addStore(
    @ZodBody(createStockLocationSchema) body: z.infer<typeof createStockLocationSchema>,
  ): Promise<StockLocationRow> {
    const made = await this.tdb.run((tx) => createStore(tx, { ...this.who(), name: body.name }));
    if (made === "name_taken")
      throw new ConflictException({ code: "name_taken", message: "Another store has this name" });
    return made;
  }

  /** Renames a store, or switches a place off or on. Nothing moves into or out of a place that is off. */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "stock_location" })
  @Patch("locations/:id")
  @ApiZodBody(updateStockLocationSchema)
  @ApiZodResponse(200, locationView)
  async changeLocation(
    @Param("id", idParam) id: string,
    @ZodBody(updateStockLocationSchema) body: z.infer<typeof updateStockLocationSchema>,
  ): Promise<StockLocationRow> {
    const changed = await this.tdb.run((tx) => updateStockLocation(tx, id, body));
    if (changed === null) throw notFound("Place");
    if (changed === "name_taken")
      throw new ConflictException({ code: "name_taken", message: "Another store has this name" });
    if (changed === "site_has_no_name")
      throw new BadRequestException({
        code: "site_has_no_name",
        message: "A site is called by its project's name",
      });
    return changed;
  }

  /** What is on hand: every item that has stock, has had stock, or has a low-stock level. */
  @RequirePermissions("stock.read")
  @Get()
  @ApiZodResponse(200, stockList)
  async list(
    @Query(new ZodValidationPipe(stockQuery)) q: z.infer<typeof stockQuery>,
  ): Promise<z.infer<typeof stockList>> {
    return {
      items: await this.tdb.run((tx) =>
        this.rows(tx, {
          ...(q.q ? { q: q.q } : {}),
          lowOnly: q.low === "true",
          ...(q.locationId ? { locationId: q.locationId } : {}),
        }),
      ),
    };
  }

  @RequirePermissions("stock.read")
  @Get("movements")
  @ApiZodResponse(200, movementList)
  async ledger(
    @Query(new ZodValidationPipe(movementQuery)) q: z.infer<typeof movementQuery>,
  ): Promise<z.infer<typeof movementList>> {
    return {
      items: await this.tdb.run((tx) =>
        this.movements(tx, {
          ...(q.catalogItemId ? { catalogItemId: q.catalogItemId } : {}),
          ...(q.locationId ? { locationId: q.locationId } : {}),
          ...(q.projectId ? { projectId: q.projectId } : {}),
          limit: q.limit,
        }),
      ),
    };
  }

  /** One item: what is on hand and where, its level, and its last hundred movements. */
  @RequirePermissions("stock.read")
  @Get("items/:id")
  @ApiZodResponse(200, itemStock)
  async item(@Param("id", idParam) id: string): Promise<z.infer<typeof itemStock>> {
    return this.tdb.run(async (tx) => {
      const item = await tx.catalog_items.findUnique({
        where: { id },
        select: { id: true, name: true, code: true, category: true, unit: true },
      });
      if (!item) throw notFound("Item");
      const [row] = await this.rows(tx, { catalogItemId: id });
      return {
        // An item that has never moved has nothing on hand anywhere.
        ...(row ?? {
          catalogItemId: item.id,
          itemName: item.name,
          itemCode: item.code,
          itemCategory: item.category as z.infer<typeof stockRow>["itemCategory"],
          itemUnit: item.unit as z.infer<typeof stockRow>["itemUnit"],
          quantity: "0",
          reorderLevel: null,
          low: false,
          places: [],
        }),
        today: await this.today(tx),
        movements: await this.movements(tx, { catalogItemId: id, limit: 100 }),
        cost:
          (requestContext.require().permissions?.has("vendors.read") ?? false)
            ? await this.cost(tx, id)
            : null,
      };
    });
  }

  /**
   * Records a movement by hand: stock found when counting starts, an issue to a project, what came back from it,
   * or a correction after a count. The quantity is typed as more than nothing; the kind says which way it goes.
   */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "stock_movement", captureResult: true })
  @Post("movements")
  @ApiZodBody(stockMovementSchema)
  @ApiZodResponse(201, moved, "Created")
  async move(@ZodBody(stockMovementSchema) body: StockMovementInput): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const movedOn = await this.day(tx, body.movedOn);
      const locationId = await this.place(tx, body);
      const out = body.kind === "issue" || (body.kind === "adjustment" && body.direction === "out");
      // Materials for a job on the factory floor: the movement names the job and goes to its project.
      let projectId = body.projectId ?? null;
      if (body.productionOrderId) {
        const [job] = await findProductionOrders(tx, { id: body.productionOrderId });
        if (!job || (projectId !== null && projectId !== job.projectId))
          throw new BadRequestException({
            code: "no_such_production_order",
            message: "There is no such production order for this project",
          });
        if (job.stage === "dispatched" || job.stage === "cancelled")
          throw new ConflictException({
            code: "production_closed",
            message: "This production order has gone out or was cancelled",
          });
        projectId = job.projectId;
      }
      const made = await recordStockMovement(tx, {
        ...this.who(),
        locationId,
        catalogItemId: body.catalogItemId,
        kind: body.kind,
        quantity: `${out ? "-" : ""}${body.quantity}`,
        movedOn,
        projectId,
        ...(body.productionOrderId ? { refType: "production_order", refId: body.productionOrderId } : {}),
        note: body.note ?? null,
      });
      if (typeof made === "string") this.refuse(made);
      return made;
    });
  }

  /** Moves stock from one place to another: out of the one and into the other, both or neither. */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "stock_transfer", captureResult: true })
  @Post("transfers")
  @ApiZodBody(stockTransferSchema)
  @ApiZodResponse(201, transferred, "Created")
  async transfer(@ZodBody(stockTransferSchema) body: StockTransferInput): Promise<{ transferId: string }> {
    return this.tdb.run(async (tx) => {
      const movedOn = await this.day(tx, body.movedOn);
      const toLocationId = await this.place(tx, {
        locationId: body.toLocationId,
        siteOfProjectId: body.toSiteOfProjectId,
      });
      const done = await transferStock(tx, {
        ...this.who(),
        fromLocationId: body.fromLocationId,
        toLocationId,
        catalogItemId: body.catalogItemId,
        quantity: body.quantity,
        movedOn,
        note: body.note ?? null,
      });
      if (done === "same_place")
        throw new BadRequestException({ code: "same_place", message: "The two places are the same" });
      if (typeof done === "string") this.refuse(done);
      return done;
    });
  }

  /** Sets the level at or below which an item is running low, or takes it away. */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "stock_reorder_level" })
  @Put("items/:id/reorder-level")
  @HttpCode(200)
  @ApiZodBody(reorderLevelSchema)
  @ApiZodResponse(200, z.object({ id: z.uuid(), reorderLevel: z.string().nullable() }))
  async level(
    @Param("id", idParam) id: string,
    @ZodBody(reorderLevelSchema) body: z.infer<typeof reorderLevelSchema>,
  ): Promise<{ id: string; reorderLevel: string | null }> {
    const set = await this.tdb.run((tx) =>
      setReorderLevel(tx, { ...this.who(), catalogItemId: id, level: body.level }),
    );
    if (!set) throw notFound("Item");
    return { id, reorderLevel: body.level };
  }
}
