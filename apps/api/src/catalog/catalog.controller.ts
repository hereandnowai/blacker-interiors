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
import {
  DESIGN_ITEM_KINDS,
  CATALOG_CATEGORIES,
  createCatalogItemSchema,
  createPriceListSchema,
  MEASURES,
  priceSchema,
  PRICING_KINDS,
  QUANTITY_UNITS,
  updateCatalogItemSchema,
  updatePriceListSchema,
  type CreateCatalogItem,
  type CreatePriceList,
  type PriceInput,
  type UpdateCatalogItem,
  type UpdatePriceList,
} from "@designos/config";
import {
  createCatalogItem,
  createPriceList,
  deleteCatalogItem,
  deletePriceList,
  findCatalogItems,
  findPriceLists,
  priceListItems,
  ratesOn,
  removePrice,
  setPrice,
  updateCatalogItem,
  updatePriceList,
  type CatalogItemRow,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const itemResponse = z.object({
  id: z.uuid(),
  code: z.string().nullable(),
  name: z.string(),
  category: z.enum(CATALOG_CATEGORIES),
  description: z.string().nullable(),
  pricing: z.enum(PRICING_KINDS),
  unit: z.enum(QUANTITY_UNITS),
  measure: z.enum(MEASURES).nullable(),
  formula: z.string().nullable(),
  taxCode: z.string().nullable(),
  /** How the item is built in the 3D view, and its usual size in millimetres, without zeros at the end. */
  shapeKind: z.enum(DESIGN_ITEM_KINDS).nullable(),
  usualWidthMm: z.string().nullable(),
  usualDepthMm: z.string().nullable(),
  usualHeightMm: z.string().nullable(),
  tags: z.array(z.string()),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const itemPage = z.object({ items: z.array(itemResponse), nextCursor: z.string().nullable() });
const itemQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.enum(CATALOG_CATEGORIES).optional(),
  /** `active` (the default) leaves out items that are switched off; `all` shows them too. */
  show: z.enum(["active", "all"]).default("active"),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().max(400).optional(),
});

const priceListResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  currency: z.string().length(3),
  region: z.string().nullable(),
  validFrom: z.iso.date(),
  validTo: z.iso.date().nullable(),
  active: z.boolean(),
  items: z.number().int(),
});
const priceListList = z.object({ items: z.array(priceListResponse) });

const price = z.object({
  item: itemResponse.pick({
    id: true,
    code: true,
    name: true,
    category: true,
    pricing: true,
    unit: true,
    active: true,
  }),
  /** Minor units per unit; null when the item has no price in this list. */
  sellMinor: z.number().int().nullable(),
  /** What it costs the firm; always null for a caller without `catalog.manage`. */
  costMinor: z.number().int().nullable(),
});
const priceListPrices = z.object({
  priceList: priceListResponse,
  items: z.array(price),
  showsCost: z.boolean(),
});

const ratesQuery = z.object({
  /** The day the rates are wanted for, `YYYY-MM-DD` on the workspace's calendar. */
  on: z.iso.date(),
  /** The currency; the workspace's own unless given. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  itemId: z.uuid().optional(),
});
const rates = z.object({
  currency: z.string().length(3),
  on: z.iso.date(),
  items: z.array(
    z.object({
      itemId: z.uuid(),
      priceListId: z.uuid(),
      priceListName: z.string(),
      sellMinor: z.number().int(),
      costMinor: z.number().int().nullable(),
    }),
  ),
});

type ItemResponse = z.infer<typeof itemResponse>;

/** A size as it was typed: "600.000" is "600". */
const tidy = (mm: string | null): string | null =>
  mm === null ? null : mm.includes(".") ? mm.replace(/\.?0+$/, "") : mm;
const toItem = (i: CatalogItemRow): ItemResponse => ({
  ...i,
  usualWidthMm: tidy(i.usualWidthMm),
  usualDepthMm: tidy(i.usualDepthMm),
  usualHeightMm: tidy(i.usualHeightMm),
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * Catalogue and rate card (PRD M7). `catalog.read` shows items, price lists and selling prices; `catalog.manage`
 * changes them and is the only way to see what an item costs the firm. Every mutation is audited by the interceptor
 * in the same transaction. No price is ever worked out here: this is data for `packages/calc`.
 */
@ApiTags("catalog")
@Controller("catalog")
export class CatalogController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private seesCost(): boolean {
    return requestContext.require().permissions?.has("catalog.manage") ?? false;
  }

  private who(): { tenantId: string; userId: string | null } {
    return {
      tenantId: requestContext.requireTenant().id,
      userId: requestContext.require().principal?.userId ?? null,
    };
  }

  @RequirePermissions("catalog.read")
  @Get("items")
  @ApiZodResponse(200, itemPage)
  async items(
    @Query(new ZodValidationPipe(itemQuery)) q: z.infer<typeof itemQuery>,
  ): Promise<z.infer<typeof itemPage>> {
    // A cursor is "name|id" of the last item of the page before; names are compared in lower case.
    let after: { name: string; id: string } | undefined;
    if (q.cursor) {
      const text = Buffer.from(q.cursor, "base64url").toString("utf8");
      const cut = text.lastIndexOf("|");
      const id = text.slice(cut + 1);
      if (cut < 0 || !z.uuid().safeParse(id).success)
        throw new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });
      after = { name: text.slice(0, cut), id };
    }
    const rows = await this.tdb.run((tx) =>
      findCatalogItems(tx, {
        ...(q.q ? { q: q.q } : {}),
        ...(q.category ? { category: q.category } : {}),
        activeOnly: q.show === "active",
        ...(after ? { after } : {}),
        limit: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toItem),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.name.toLowerCase()}|${last.id}`, "utf8").toString("base64url")
          : null,
    };
  }

  @RequirePermissions("catalog.read")
  @Get("items/:id")
  @ApiZodResponse(200, itemResponse)
  async item(@Param("id", idParam) id: string): Promise<ItemResponse> {
    const [row] = await this.tdb.run((tx) => findCatalogItems(tx, { id }));
    if (!row) throw notFound("Item");
    return toItem(row);
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "catalog_item", captureResult: true })
  @Post("items")
  @ApiZodBody(createCatalogItemSchema)
  @ApiZodResponse(201, itemResponse, "Created")
  async createItem(@ZodBody(createCatalogItemSchema) body: CreateCatalogItem): Promise<ItemResponse> {
    const row = await this.tdb.run((tx) => createCatalogItem(tx, { ...this.who(), item: body }));
    if (row === "code_taken")
      throw new ConflictException({ code: "code_taken", message: "Another item already has this code" });
    return toItem(row);
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "catalog_item", captureResult: true })
  @Patch("items/:id")
  @ApiZodBody(updateCatalogItemSchema)
  @ApiZodResponse(200, itemResponse)
  async updateItem(
    @Param("id", idParam) id: string,
    @ZodBody(updateCatalogItemSchema) body: UpdateCatalogItem,
  ): Promise<ItemResponse> {
    const row = await this.tdb.run((tx) => updateCatalogItem(tx, { id, changes: body }));
    if (row === "not_found") throw notFound("Item");
    if (row === "code_taken")
      throw new ConflictException({ code: "code_taken", message: "Another item already has this code" });
    if ("field" in row) {
      throw new BadRequestException({
        code: "validation_failed",
        message: row.message,
        details: { field: row.field },
      });
    }
    return toItem(row);
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "catalog_item" })
  @Delete("items/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async deleteItem(@Param("id", idParam) id: string): Promise<{ id: string }> {
    const gone = await this.tdb.run((tx) => deleteCatalogItem(tx, id));
    if (gone === "in_use") {
      throw new ConflictException({
        code: "item_in_use",
        message: "This item has been in stock: switch it off instead of removing it",
      });
    }
    if (!gone) throw notFound("Item");
    return { id };
  }

  @RequirePermissions("catalog.read")
  @Get("price-lists")
  @ApiZodResponse(200, priceListList)
  async priceLists(): Promise<z.infer<typeof priceListList>> {
    return { items: await this.tdb.run((tx) => findPriceLists(tx)) };
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "price_list", captureResult: true })
  @Post("price-lists")
  @ApiZodBody(createPriceListSchema)
  @ApiZodResponse(201, priceListResponse, "Created")
  async createList(
    @ZodBody(createPriceListSchema) body: CreatePriceList,
  ): Promise<z.infer<typeof priceListResponse>> {
    const row = await this.tdb.run((tx) => createPriceList(tx, { ...this.who(), list: body }));
    if (row === "name_taken")
      throw new ConflictException({
        code: "name_taken",
        message: "Another price list already has this name",
      });
    if (row === "unknown_currency") {
      throw new BadRequestException({
        code: "validation_failed",
        message: "Unknown currency",
        details: { field: "currency" },
      });
    }
    return row;
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "price_list", captureResult: true })
  @Patch("price-lists/:id")
  @ApiZodBody(updatePriceListSchema)
  @ApiZodResponse(200, priceListResponse)
  async updateList(
    @Param("id", idParam) id: string,
    @ZodBody(updatePriceListSchema) body: UpdatePriceList,
  ): Promise<z.infer<typeof priceListResponse>> {
    const row = await this.tdb.run((tx) => updatePriceList(tx, { id, changes: body }));
    if (row === "not_found") throw notFound("Price list");
    if (row === "name_taken")
      throw new ConflictException({
        code: "name_taken",
        message: "Another price list already has this name",
      });
    if (row === "bad_period") {
      throw new BadRequestException({
        code: "validation_failed",
        message: "The last day cannot be before the first",
        details: { field: "validTo" },
      });
    }
    return row;
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "price_list" })
  @Delete("price-lists/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async deleteList(@Param("id", idParam) id: string): Promise<{ id: string }> {
    if (!(await this.tdb.run((tx) => deletePriceList(tx, id)))) throw notFound("Price list");
    return { id };
  }

  /** A price list with every item in use and its price there (or none): the page a rate card is edited on. */
  @RequirePermissions("catalog.read")
  @Get("price-lists/:id/prices")
  @ApiZodResponse(200, priceListPrices)
  async prices(@Param("id", idParam) id: string): Promise<z.infer<typeof priceListPrices>> {
    const showsCost = this.seesCost();
    return this.tdb.run(async (tx) => {
      const [priceList] = await findPriceLists(tx, { id });
      if (!priceList) throw notFound("Price list");
      return {
        priceList,
        items: await priceListItems(tx, { priceListId: id, withCost: showsCost }),
        showsCost,
      };
    });
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "price", captureResult: true })
  @Put("price-lists/:id/prices/:itemId")
  @ApiZodBody(priceSchema)
  @ApiZodResponse(200, z.object({ id: z.uuid(), itemId: z.uuid(), sellMinor: z.number().int() }))
  async putPrice(
    @Param("id", idParam) id: string,
    @Param("itemId", idParam) itemId: string,
    @ZodBody(priceSchema) body: PriceInput,
  ): Promise<{ id: string; itemId: string; sellMinor: number }> {
    const saved = await this.tdb.run((tx) =>
      setPrice(tx, {
        ...this.who(),
        priceListId: id,
        itemId,
        sellMinor: body.sellMinor,
        costMinor: body.costMinor,
      }),
    );
    if (!saved) throw notFound("Price list or item");
    return { id, itemId, sellMinor: body.sellMinor };
  }

  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "price" })
  @Delete("price-lists/:id/prices/:itemId")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid(), itemId: z.uuid() }))
  async deletePrice(
    @Param("id", idParam) id: string,
    @Param("itemId", idParam) itemId: string,
  ): Promise<{ id: string; itemId: string }> {
    if (!(await this.tdb.run((tx) => removePrice(tx, { priceListId: id, itemId })))) throw notFound("Price");
    return { id, itemId };
  }

  /** The rate of every priced item (or of one) on a day: what the quote builder fills in when an item is picked. */
  @RequirePermissions("catalog.read")
  @Get("rates")
  @ApiZodResponse(200, rates)
  async rates(
    @Query(new ZodValidationPipe(ratesQuery)) q: z.infer<typeof ratesQuery>,
  ): Promise<z.infer<typeof rates>> {
    const tenantId = requestContext.requireTenant().id;
    const withCost = this.seesCost();
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { base_currency: true },
      });
      if (!tenant) throw notFound("Tenant");
      const currency = q.currency ?? tenant.base_currency.trim();
      return {
        currency,
        on: q.on,
        items: await ratesOn(tx, { currency, on: q.on, withCost, ...(q.itemId ? { itemId: q.itemId } : {}) }),
      };
    });
  }
}
