import type { CatalogCategory, DesignItemKind, PricingKind, QuantityUnit } from "@designos/config";
import type { TenantTx } from "./client.js";

/**
 * Blacker's starter catalogue (plan question P2-Q8): the items of the reference estimate with the rates printed on
 * it, and the materials of its "Material details" table. Rates are rupees per unit. What an item costs Blacker is
 * not known, so no cost is seeded and low-margin warnings stay silent until Blacker enters costs.
 */
interface StarterItem {
  code: string;
  name: string;
  category: CatalogCategory;
  pricing: PricingKind;
  unit: QuantityUnit;
  /** Rupees per unit as on the reference estimate; absent where the estimate prints no rate. */
  rate?: number;
  tags?: string[];
  /** What kind of piece it is in the 3D view; a design that is furnished by rule takes the item of each kind. */
  shapeKind?: DesignItemKind;
}

const module_ = (code: string, name: string, rate: number, shapeKind?: DesignItemKind): StarterItem => ({
  code,
  name,
  category: "module",
  pricing: "area",
  unit: "sqft",
  rate,
  ...(shapeKind ? { shapeKind } : {}),
});
const plain = (code: string, name: string, category: CatalogCategory): StarterItem => ({
  code,
  name,
  category,
  pricing: "unit",
  unit: "no",
});

export const BLACKER_CATALOGUE: readonly StarterItem[] = [
  module_("K-LOFT", "Loft", 950, "loft"),
  module_("K-WALL", "Wall unit", 1350, "wall_unit"),
  module_("K-BASE", "Base unit", 1650, "base_unit"),
  module_("K-TALL", "Tall unit", 1650, "tall_unit"),
  module_("WARDROBE", "Wardrobe", 1500, "wardrobe"),
  module_("TV-UNIT", "TV unit", 1350, "tv_unit"),
  module_("POOJA", "Pooja unit", 1500),
  module_("SHOE-RACK", "Shoe rack", 1350, "shoe_rack"),
  module_("PASSAGE", "Passage unit", 1500),
  module_("FOYER", "Foyer unit", 1350),
  module_("HANGER", "Used cloth hanger", 1250),
  module_("SIDE-TABLE", "Side table", 1500),
  module_("DRESSING", "Dressing mirror storage", 1500),
  module_("STUDY", "Study unit", 1500, "study_table"),
  module_("SEAT-SIDE", "Seater side storage", 1350),
  module_("SEAT-STORE", "Seater cum storage", 1500),
  module_("VANITY", "Bathroom vanity unit", 1650),
  module_("BALCONY", "Balcony seating", 1450),
  module_("WASH-UNIT", "Washing machine / basin unit", 1450),
  module_("IRON-TABLE", "TV unit / ironing table", 1250),
  {
    code: "FALSE-CEIL",
    name: "False ceiling",
    category: "service",
    pricing: "area",
    unit: "sqft",
    rate: 165,
  },
  {
    code: "GRANITE-MID",
    name: "Granite, mid variant",
    category: "service",
    pricing: "area",
    unit: "sqft",
    rate: 750,
    tags: ["granite"],
  },
  {
    code: "UPVC-WIN",
    name: "UPVC window, 3 track / door",
    category: "service",
    pricing: "area",
    unit: "sqft",
    rate: 450,
  },
  {
    code: "INV-GRILL",
    name: "Invisible grill",
    category: "service",
    pricing: "area",
    unit: "sqft",
    rate: 255,
  },
  { code: "BIRD-NET", name: "Birds net", category: "service", pricing: "area", unit: "sqft", rate: 45 },
  {
    code: "CIVIL",
    name: "Civil works (demolishing, plumbing, electrical, debris disposal)",
    category: "service",
    pricing: "lump_sum",
    unit: "ls",
    tags: ["civil", "plumbing", "electrical"],
  },
  {
    code: "GAS-PIPE",
    name: "Gas pipe line, heavy",
    category: "service",
    pricing: "lump_sum",
    unit: "ls",
    rate: 12500,
  },
  {
    code: "DESIGN",
    name: "Design (3D and 2D)",
    category: "service",
    pricing: "lump_sum",
    unit: "ls",
    rate: 25000,
  },
  {
    code: "TRANSPORT",
    name: "Transport, loading and unloading, packing and cleaning",
    category: "service",
    pricing: "lump_sum",
    unit: "ls",
    rate: 25000,
    tags: ["transport", "unloading"],
  },
  {
    code: "KIT-ACC",
    name: "Kitchen accessories set (3 drawers, oil pull-out, dustbin and detergent holder, tandem drawers)",
    category: "accessory",
    pricing: "lump_sum",
    unit: "ls",
    rate: 42500,
  },
  { code: "SWING", name: "Swing hooks", category: "accessory", pricing: "lump_sum", unit: "ls", rate: 8500 },
  { code: "CURTAIN-ROD", name: "Curtain rod, SS", category: "accessory", pricing: "unit", unit: "no" },
  {
    code: "CLOTH-DRIER",
    name: "Cloth drier, 7 inch, 5 tier",
    category: "accessory",
    pricing: "unit",
    unit: "no",
    rate: 4500,
  },
  { code: "HYD-COT", name: "Hydraulic cot", category: "appliance", pricing: "unit", unit: "no" },
  plain("PLY-BWP", "BWP grade ply (kitchen floor modules and vanity)", "material"),
  plain("PLY-BWR", "BWR grade ply (kitchen wall modules and loft)", "material"),
  plain("PLY-MR", "MR grade ply (living and bedroom areas)", "material"),
  plain("HW-HINGE", "EBCO soft close hinge and tandem channel", "hardware"),
  plain("HW-EBCO", "EBCO hardware and accessories", "hardware"),
  plain("LAM-EXT", "External laminate (Merino / Virgo / Manilam)", "finish"),
  plain("LAM-INT", "Internal laminate, 0.7 mm half white (SF / liner)", "finish"),
  plain("EDGE-BAND", "Edge banding (matt / glossy)", "finish"),
];

export const BLACKER_PRICE_LIST = {
  name: "Rate card 2026",
  currency: "INR",
  validFrom: "2026-01-01",
} as const;

/**
 * Seeds the starter catalogue and its price list for a workspace that has no catalogue at all. A workspace that has
 * started its own catalogue is never touched.
 */
export async function seedBlackerCatalogue(tx: TenantTx, tenantId: string): Promise<boolean> {
  if ((await tx.catalog_items.count({ where: { tenant_id: tenantId } })) > 0) return false;
  const list = await tx.price_lists.create({
    data: {
      tenant_id: tenantId,
      name: BLACKER_PRICE_LIST.name,
      currency: BLACKER_PRICE_LIST.currency,
      valid_from: new Date(`${BLACKER_PRICE_LIST.validFrom}T00:00:00.000Z`),
    },
    select: { id: true },
  });
  for (const item of BLACKER_CATALOGUE) {
    const row = await tx.catalog_items.create({
      data: {
        tenant_id: tenantId,
        code: item.code,
        name: item.name,
        category: item.category,
        pricing: item.pricing,
        unit: item.unit,
        shape_kind: item.shapeKind ?? null,
        tags: item.tags ?? [],
      },
      select: { id: true },
    });
    if (item.rate !== undefined) {
      await tx.price_list_items.create({
        data: {
          tenant_id: tenantId,
          price_list_id: list.id,
          catalog_item_id: row.id,
          sell_minor: BigInt(item.rate) * 100n, // rupees to paise
        },
        select: { id: true },
      });
    }
  }
  return true;
}
