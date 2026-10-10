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
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { money, unitPriceOfPack } from "@designos/calc";
import {
  CATALOG_CATEGORIES,
  createVendorSchema,
  QUANTITY_UNITS,
  updateVendorSchema,
  vendorPriceSchema,
  type CreateVendor,
  type UpdateVendor,
  type VendorPriceInput,
} from "@designos/config";
import {
  createVendor,
  deleteVendor,
  deleteVendorPrice,
  findCatalogItems,
  findVendorPrices,
  findVendors,
  saveVendorPrice,
  updateVendor,
  type TenantTx,
  type VendorPriceRow,
  type VendorRow,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const vendorView = z.object({
  id: z.uuid(),
  code: z.string().nullable(),
  name: z.string(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  country: z.string().nullable(),
  taxNumber: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  notes: z.string().nullable(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
type VendorView = z.infer<typeof vendorView>;
const vendorList = z.object({ items: z.array(vendorView) });
/** `show=active` leaves out vendors that are switched off. */
const vendorQuery = z.object({
  q: z.string().trim().max(100).optional(),
  show: z.enum(["active", "all"]).default("all"),
});

const priceView = z.object({
  id: z.uuid(),
  vendorId: z.uuid(),
  vendorName: z.string(),
  vendorActive: z.boolean(),
  catalogItemId: z.uuid(),
  itemName: z.string(),
  itemCode: z.string().nullable(),
  itemCategory: z.enum(CATALOG_CATEGORIES),
  /** The item's own unit, in which stock of it is counted. */
  itemUnit: z.enum(QUANTITY_UNITS),
  currency: z.string().length(3),
  /** For one pack as the vendor sells it, before tax. */
  priceMinor: z.number().int(),
  /** How many of the item's unit one pack holds ("1", "32", "2.5"). */
  packSize: z.string(),
  packLabel: z.string().nullable(),
  minPacks: z.string().nullable(),
  leadDays: z.number().int().nullable(),
  vendorCode: z.string().nullable(),
  validFrom: z.iso.date(),
  note: z.string().nullable(),
  /** True for the price that holds today: the newest that has started. */
  current: z.boolean(),
  /** What one of the item's unit comes to at this price: for comparing vendors who sell in different packs. */
  unitPriceMinor: z.number().int(),
});
type PriceView = z.infer<typeof priceView>;
const priceList = z.object({
  /** "Today" on the workspace's calendar: the day "current" is said for. */
  today: z.iso.date(),
  items: z.array(priceView),
});
const removed = z.object({ id: z.uuid() });

const toVendor = (v: VendorRow): VendorView => ({
  ...v,
  createdAt: v.createdAt.toISOString(),
  updatedAt: v.updatedAt.toISOString(),
});

/** A price with what one unit comes to, which the engine works out. */
const toPrice = (p: VendorPriceRow): PriceView => ({
  ...p,
  unitPriceMinor: Number(unitPriceOfPack(money(BigInt(p.priceMinor), p.currency), p.packSize).minor),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * Vendors and what they charge (PRD M11, Phase 5 S1). `vendors.read` shows who the firm buys from and their
 * prices, which are what things cost the firm; `vendors.manage` keeps them. A price is for one pack as the vendor
 * sells it; what one unit comes to is worked out by `packages/calc`, never here. Every mutation is audited by the
 * interceptor in the same transaction.
 */
@ApiTags("procurement")
@Controller()
export class VendorsController {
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

  private clash(what: "name_taken" | "code_taken"): ConflictException {
    return new ConflictException({
      code: what,
      message: what === "name_taken" ? "Another vendor has this name" : "Another vendor has this code",
    });
  }

  @RequirePermissions("vendors.read")
  @Get("vendors")
  @ApiZodResponse(200, vendorList)
  async list(
    @Query(new ZodValidationPipe(vendorQuery)) q: z.infer<typeof vendorQuery>,
  ): Promise<z.infer<typeof vendorList>> {
    const rows = await this.tdb.run((tx) =>
      findVendors(tx, { ...(q.q ? { q: q.q } : {}), activeOnly: q.show === "active" }),
    );
    return { items: rows.map(toVendor) };
  }

  @RequirePermissions("vendors.manage")
  @AuditEntity({ type: "vendor" })
  @Post("vendors")
  @ApiZodBody(createVendorSchema)
  @ApiZodResponse(201, vendorView, "Created")
  async create(@ZodBody(createVendorSchema) body: CreateVendor): Promise<VendorView> {
    const made = await this.tdb.run((tx) => createVendor(tx, { ...this.who(), vendor: body }));
    if (typeof made === "string") throw this.clash(made);
    return toVendor(made);
  }

  @RequirePermissions("vendors.read")
  @Get("vendors/:id")
  @ApiZodResponse(200, vendorView)
  async get(@Param("id", idParam) id: string): Promise<VendorView> {
    const [row] = await this.tdb.run((tx) => findVendors(tx, { id }));
    if (!row) throw notFound("Vendor");
    return toVendor(row);
  }

  @RequirePermissions("vendors.manage")
  @AuditEntity({ type: "vendor" })
  @Patch("vendors/:id")
  @ApiZodBody(updateVendorSchema)
  @ApiZodResponse(200, vendorView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateVendorSchema) body: UpdateVendor,
  ): Promise<VendorView> {
    const changed = await this.tdb.run((tx) => updateVendor(tx, id, body));
    if (changed === null) throw notFound("Vendor");
    if (typeof changed === "string") throw this.clash(changed);
    return toVendor(changed);
  }

  /** Removes a vendor with the prices kept for it. One that purchase orders name stays, and is switched off. */
  @RequirePermissions("vendors.manage")
  @AuditEntity({ type: "vendor" })
  @Delete("vendors/:id")
  @HttpCode(200)
  @ApiZodResponse(200, removed)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    const gone = await this.tdb.run((tx) => deleteVendor(tx, id));
    if (gone === "in_use") {
      throw new ConflictException({
        code: "vendor_in_use",
        message: "Purchase orders name this vendor: switch it off instead of removing it",
      });
    }
    if (!gone) throw notFound("Vendor");
    return { id };
  }

  /** Everything a vendor has charged and charges: per item the newest first, the one that holds today marked. */
  @RequirePermissions("vendors.read")
  @Get("vendors/:id/prices")
  @ApiZodResponse(200, priceList)
  async prices(@Param("id", idParam) id: string): Promise<z.infer<typeof priceList>> {
    return this.tdb.run(async (tx) => {
      const [vendor] = await findVendors(tx, { id });
      if (!vendor) throw notFound("Vendor");
      const today = await this.today(tx);
      return { today, items: (await findVendorPrices(tx, { vendorId: id, on: today })).map(toPrice) };
    });
  }

  /**
   * Writes what a vendor charges for an item from a day on. The same item and day again replaces what was
   * written; a later day adds a price and leaves the earlier one as it was.
   */
  @RequirePermissions("vendors.manage")
  @AuditEntity({ type: "vendor_price" })
  @Put("vendors/:id/prices")
  @ApiZodBody(vendorPriceSchema)
  @ApiZodResponse(200, priceView)
  async setPrice(
    @Param("id", idParam) id: string,
    @ZodBody(vendorPriceSchema) body: VendorPriceInput,
  ): Promise<PriceView> {
    return this.tdb.run(async (tx) => {
      const saved = await saveVendorPrice(tx, { ...this.who(), vendorId: id, price: body });
      if (saved === "no_vendor") throw notFound("Vendor");
      if (saved === "no_item")
        throw new BadRequestException({ code: "no_such_item", message: "The catalogue has no such item" });
      if (saved === "no_currency")
        throw new BadRequestException({ code: "no_such_currency", message: "There is no such currency" });
      const row = (await findVendorPrices(tx, { vendorId: id, on: await this.today(tx) })).find(
        (p) => p.id === saved.id,
      );
      if (!row) throw new Error("The price was not readable");
      return toPrice(row);
    });
  }

  @RequirePermissions("vendors.manage")
  @AuditEntity({ type: "vendor_price" })
  @Delete("vendors/:id/prices/:priceId")
  @HttpCode(200)
  @ApiZodResponse(200, removed)
  async removePrice(
    @Param("id", idParam) id: string,
    @Param("priceId", idParam) priceId: string,
  ): Promise<{ id: string }> {
    if (!(await this.tdb.run((tx) => deleteVendorPrice(tx, { vendorId: id, id: priceId }))))
      throw notFound("Price");
    return { id: priceId };
  }

  /**
   * Who sells a catalogue item, and for how much today: each vendor's current price, the cheapest unit first
   * within a currency. Vendors that are switched off are left out.
   */
  @RequirePermissions("vendors.read")
  @Get("catalog/items/:id/vendor-prices")
  @ApiZodResponse(200, priceList)
  async offers(@Param("id", idParam) itemId: string): Promise<z.infer<typeof priceList>> {
    return this.tdb.run(async (tx) => {
      const [item] = await findCatalogItems(tx, { id: itemId });
      if (!item) throw notFound("Item");
      const today = await this.today(tx);
      const offers = (await findVendorPrices(tx, { catalogItemId: itemId, on: today, currentOnly: true }))
        .filter((p) => p.vendorActive)
        .map(toPrice);
      // Ordered by what the engine worked out; nothing is worked out in the ordering.
      offers.sort(
        (a, b) =>
          a.currency.localeCompare(b.currency) ||
          a.unitPriceMinor - b.unitPriceMinor ||
          a.vendorName.localeCompare(b.vendorName),
      );
      return { today, items: offers };
    });
  }
}
