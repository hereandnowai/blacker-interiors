/**
 * Stock as the API returns it (`GET /stock`, `GET /stock/items/:id`). Quantities are text with up to three
 * decimals, in the item's own unit; they were added up by the database, exactly.
 */
export interface StockLocation {
  id: string;
  name: string;
  kind: "store" | "site";
  projectId: string | null;
  active: boolean;
}

export interface StockRow {
  catalogItemId: string;
  itemName: string;
  itemCode: string | null;
  itemCategory: string;
  itemUnit: string;
  /** Over all places together. */
  quantity: string;
  reorderLevel: string | null;
  low: boolean;
  places: { locationId: string; locationName: string; locationKind: "store" | "site"; quantity: string }[];
}

export interface StockMovement {
  id: string;
  kind:
    | "opening"
    | "receipt"
    | "vendor_return"
    | "issue"
    | "return"
    | "transfer_out"
    | "transfer_in"
    | "adjustment";
  /** Signed: more than nothing came in, less went out. */
  quantity: string;
  movedOn: string;
  locationName: string;
  projectName: string | null;
  note: string | null;
  createdBy: string | null;
}

export interface ItemStock extends StockRow {
  today: string;
  movements: StockMovement[];
  /** What one unit costs, for those who see what things cost; null otherwise, and until something was bought. */
  cost: { currency: string; lastMinor: number; averageMinor: number } | null;
}

/** What a person can record by hand, as the form offers it: the kind, and for a correction which way. */
export const STOCK_ENTRIES = ["opening", "issue", "return", "adjust_in", "adjust_out"] as const;
export type StockEntry = (typeof STOCK_ENTRIES)[number];
