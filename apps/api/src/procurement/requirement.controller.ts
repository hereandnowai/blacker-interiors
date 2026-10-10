import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Put,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { materialRequirement, shortfall, type NeedLine, type RecipeLine } from "@designos/calc";
import { CATALOG_CATEGORIES, QUANTITY_UNITS, recipeSchema, type RecipeInput } from "@designos/config";
import {
  findCatalogItems,
  findProjects,
  findQuotes,
  findRecipes,
  getQuoteVersion,
  listQuoteVersions,
  onOrderForProject,
  projectMaterials,
  setRecipe,
  stockTotals,
  type RecipeLineRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { compute } from "../quotes/quote-model.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const material = {
  materialId: z.uuid(),
  name: z.string(),
  code: z.string().nullable(),
  category: z.enum(CATALOG_CATEGORIES),
  /** The unit the material is counted in. */
  unit: z.enum(QUANTITY_UNITS),
};
const recipeView = z.object({
  catalogItemId: z.uuid(),
  itemName: z.string(),
  /** The unit one "unit of the item" is: what the quantities below are for one of. */
  itemUnit: z.enum(QUANTITY_UNITS),
  materials: z.array(
    z.object({
      ...material,
      /** Of the material, for one unit of the item. */
      perUnit: z.string(),
      wastagePercent: z.string(),
    }),
  ),
});
type RecipeView = z.infer<typeof recipeView>;

/** Why a line of the quote adds nothing to the list. */
const SKIPPED = ["no_recipe", "no_quantity", "unit_differs"] as const;
const requirementView = z.object({
  /** The accepted quotes the list is worked out from. */
  quotes: z.array(z.object({ id: z.uuid(), number: z.string(), versionNo: z.number().int() })),
  needs: z.array(
    z.object({
      ...material,
      /** What the work itself uses, before wastage. */
      net: z.string(),
      /** What to have: with wastage, rounded up. */
      quantity: z.string(),
      /** What has gone to the project (issues less what came back), and what its site holds. */
      issued: z.string(),
      atSite: z.string(),
      /** What all stores and sites hold together, for information. */
      onHand: z.string(),
      /** What is still missing for this project: needed less issued and at the site, never less than nothing. */
      short: z.string(),
      /** What the project's open purchase orders still have to deliver, and what is left to order after that. */
      onOrder: z.string(),
      toOrder: z.string(),
    }),
  ),
  /** Lines picked from the catalogue that add nothing to the list, and why. */
  skipped: z.array(
    z.object({
      quoteNumber: z.string(),
      section: z.string(),
      description: z.string(),
      reason: z.enum(SKIPPED),
    }),
  ),
  /** How many lines of the quotes were typed by hand and not picked from the catalogue: they are not counted. */
  unlinked: z.number().int(),
});
type RequirementView = z.infer<typeof requirementView>;

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

const toMaterial = (r: RecipeLineRow) => ({
  materialId: r.materialId,
  name: r.materialName,
  code: r.materialCode,
  category: r.materialCategory,
  unit: r.materialUnit,
});

/**
 * What a job needs (PRD M11 "material requirement from approved BOQ", Phase 5 S3). A catalogue item has a recipe:
 * what one unit of it uses of each material. The quantities of a project's accepted quotes times the recipes give
 * the list of materials, which is set against what has gone to the project and what its site holds. The
 * arithmetic is `packages/calc`'s (`materialRequirement`, `shortfall`); nothing is worked out here, and no AI is
 * involved. Whoever keeps the catalogue keeps the recipes.
 */
@ApiTags("procurement")
@Controller()
export class RequirementController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private who(): { tenantId: string; userId: string | null } {
    return {
      tenantId: requestContext.requireTenant().id,
      userId: requestContext.require().principal?.userId ?? null,
    };
  }

  private async recipe(tx: TenantTx, itemId: string): Promise<RecipeView> {
    const [item] = await findCatalogItems(tx, { id: itemId });
    if (!item) throw notFound("Item");
    return {
      catalogItemId: item.id,
      itemName: item.name,
      itemUnit: item.unit,
      materials: (await findRecipes(tx, [itemId])).map((r) => ({
        ...toMaterial(r),
        perUnit: r.perUnit,
        wastagePercent: r.wastagePercent,
      })),
    };
  }

  @RequirePermissions("catalog.read")
  @Get("catalog/items/:id/recipe")
  @ApiZodResponse(200, recipeView)
  async getRecipe(@Param("id", idParam) id: string): Promise<RecipeView> {
    return this.tdb.run((tx) => this.recipe(tx, id));
  }

  /** Writes an item's recipe as a whole; an empty list takes it away. */
  @RequirePermissions("catalog.manage")
  @AuditEntity({ type: "catalog_recipe", captureResult: true })
  @Put("catalog/items/:id/recipe")
  @HttpCode(200)
  @ApiZodBody(recipeSchema)
  @ApiZodResponse(200, recipeView)
  async putRecipe(
    @Param("id", idParam) id: string,
    @ZodBody(recipeSchema) body: RecipeInput,
  ): Promise<RecipeView> {
    return this.tdb.run(async (tx) => {
      const saved = await setRecipe(tx, { ...this.who(), catalogItemId: id, materials: body.materials });
      if (saved === "no_item") throw notFound("Item");
      if (saved === "no_material")
        throw new BadRequestException({
          code: "no_such_material",
          message: "The catalogue has no such material",
        });
      if (saved === "own_material")
        throw new BadRequestException({
          code: "own_material",
          message: "An item is not a material of itself",
        });
      return this.recipe(tx, id);
    });
  }

  /**
   * What a project needs in materials, from its accepted quotes, with what has gone to it so far. For whoever sees
   * stock and can see the project.
   */
  @RequirePermissions("stock.read")
  @Get("projects/:id/material-requirement")
  @ApiZodResponse(200, requirementView)
  async requirement(@Param("id", idParam) projectId: string): Promise<RequirementView> {
    const ctx = requestContext.require();
    const all = ctx.permissions?.has("projects.read_all") ?? false;
    return this.tdb.run(async (tx) => {
      const [project] = await findProjects(tx, {
        id: projectId,
        ...(all ? {} : { memberUserId: ctx.principal?.userId ?? "" }),
      });
      if (!project) throw notFound("Project");

      // The lines of every accepted quote of the project, each with the quantity the engine found for it.
      const quotes: RequirementView["quotes"] = [];
      const picked: {
        id: string;
        itemId: string;
        quantity: string | null;
        unit: string | null;
        quoteNumber: string;
        section: string;
        description: string;
      }[] = [];
      let unlinked = 0;
      for (const quote of await findQuotes(tx, { projectId })) {
        const accepted = (await listQuoteVersions(tx, quote.id)).find((v) => v.status === "accepted");
        if (!accepted) continue;
        const version = await getQuoteVersion(tx, { quoteId: quote.id, versionNo: accepted.versionNo });
        if (!version) continue;
        quotes.push({ id: quote.id, number: quote.number, versionNo: accepted.versionNo });
        const { result } = compute(version);
        version.sections.forEach((section, s) => {
          section.lines.forEach((line, l) => {
            if (!line.catalogItemId) {
              unlinked += 1;
              return;
            }
            picked.push({
              id: `${quote.id}:${String(s)}:${String(l)}`,
              itemId: line.catalogItemId,
              quantity: line.kind === "lump_sum" ? null : (result.sections[s]?.lines[l]?.quantity ?? null),
              unit: line.unit,
              quoteNumber: quote.number,
              section: section.title,
              description: line.description,
            });
          });
        });
      }

      const itemIds = [...new Set(picked.map((p) => p.itemId))];
      const units = new Map<string, string>();
      for (const id of itemIds) {
        const [item] = await findCatalogItems(tx, { id });
        if (item) units.set(id, item.unit);
      }
      const recipeRows = await findRecipes(tx, itemIds);
      const recipes: Record<string, RecipeLine[]> = {};
      for (const row of recipeRows) {
        (recipes[row.catalogItemId] ??= []).push({
          materialId: row.materialId,
          perUnit: row.perUnit,
          wastagePercent: row.wastagePercent,
        });
      }
      // A line counts when it has a quantity in its item's own unit: a recipe is per unit of the item.
      const skipped: RequirementView["skipped"] = [];
      const lines: NeedLine[] = [];
      for (const p of picked) {
        const reason =
          p.quantity === null
            ? "no_quantity"
            : p.unit !== units.get(p.itemId)
              ? "unit_differs"
              : (recipes[p.itemId] ?? []).length === 0
                ? "no_recipe"
                : null;
        if (reason === null && p.quantity !== null)
          lines.push({ id: p.id, itemId: p.itemId, quantity: p.quantity });
        else if (reason !== null)
          skipped.push({
            quoteNumber: p.quoteNumber,
            section: p.section,
            description: p.description,
            reason,
          });
      }
      const worked = materialRequirement(lines, recipes);

      const gone = new Map((await projectMaterials(tx, projectId)).map((m) => [m.catalogItemId, m]));
      const coming = new Map(
        (await onOrderForProject(tx, projectId)).map((m) => [m.catalogItemId, m.quantity]),
      );
      const names = new Map(recipeRows.map((r) => [r.materialId, toMaterial(r)]));
      const needs: RequirementView["needs"] = [];
      for (const need of worked.needs) {
        const what = names.get(need.materialId);
        if (!what) continue;
        const [total] = await stockTotals(tx, { catalogItemId: need.materialId });
        const issued = gone.get(need.materialId)?.issued ?? "0";
        const atSite = gone.get(need.materialId)?.atSite ?? "0";
        needs.push({
          ...what,
          net: need.net,
          quantity: need.quantity,
          issued,
          atSite,
          // A total below nothing cannot be: the ledger refuses it. Shown as nothing if it ever were.
          onHand: total && !total.quantity.startsWith("-") ? total.quantity : "0",
          short: shortfall(need.quantity, [issued, atSite]),
          onOrder: coming.get(need.materialId) ?? "0",
          toOrder: shortfall(need.quantity, [issued, atSite, coming.get(need.materialId) ?? "0"]),
        });
      }
      needs.sort((a, b) => a.name.localeCompare(b.name));
      return { quotes, needs, skipped, unlinked };
    });
  }
}
