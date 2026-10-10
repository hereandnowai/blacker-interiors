import "server-only";

export const CATALOG_CATEGORIES = [
  "module",
  "material",
  "finish",
  "hardware",
  "accessory",
  "service",
  "appliance",
] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];
export const PRICING_KINDS = ["area", "running_length", "unit", "lump_sum", "formula"] as const;
export type PricingKind = (typeof PRICING_KINDS)[number];
export const QUANTITY_UNITS = [
  "sqft",
  "sqm",
  "rft",
  "m",
  "cft",
  "cum",
  "no",
  "set",
  "ls",
  "sheet",
  "kg",
  "l",
  "box",
  "roll",
  "pair",
  "bag",
] as const;
export const MEASURES = ["W*H", "W*D", "H*D", "W*H*D"] as const;

/** The translation key of a measure ("W*H" is `measures.WH`: a key cannot hold a star). */
export const measureKey = (measure: string): string => measure.replaceAll("*", "");

/** A catalogue item as the API returns it (`GET /catalog/items`). */
export interface CatalogItem {
  id: string;
  code: string | null;
  name: string;
  category: CatalogCategory;
  description: string | null;
  pricing: PricingKind;
  unit: string;
  measure: string | null;
  formula: string | null;
  taxCode: string | null;
  /** How it is built in the 3D view, and its usual size in millimetres. */
  shapeKind: string | null;
  usualWidthMm: string | null;
  usualDepthMm: string | null;
  usualHeightMm: string | null;
  tags: string[];
  active: boolean;
}

export interface PriceList {
  id: string;
  name: string;
  currency: string;
  region: string | null;
  validFrom: string;
  validTo: string | null;
  active: boolean;
  items: number;
}

export interface PriceListPrices {
  priceList: PriceList;
  items: {
    item: Pick<CatalogItem, "id" | "code" | "name" | "category" | "pricing" | "unit" | "active">;
    sellMinor: number | null;
    costMinor: number | null;
  }[];
  /** False for someone who only reads the catalogue: costs are then always empty. */
  showsCost: boolean;
}
