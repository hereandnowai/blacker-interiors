/**
 * Vendors as the API returns them (`GET /vendors`, `GET /vendors/:id/prices`). Amounts ending in `Minor` are whole
 * minor units of the price's currency; what one unit comes to was worked out by the engine on the server.
 */
export interface Vendor {
  id: string;
  code: string | null;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  taxNumber: string | null;
  paymentTerms: string | null;
  notes: string | null;
  active: boolean;
}

export interface VendorPrice {
  id: string;
  vendorId: string;
  vendorName: string;
  catalogItemId: string;
  itemName: string;
  itemCode: string | null;
  itemCategory: string;
  /** The item's own unit, in which stock of it is counted. */
  itemUnit: string;
  currency: string;
  /** For one pack as the vendor sells it, before tax. */
  priceMinor: number;
  /** How many of the item's unit one pack holds ("1", "32", "2.5"). */
  packSize: string;
  packLabel: string | null;
  minPacks: string | null;
  leadDays: number | null;
  vendorCode: string | null;
  validFrom: string;
  note: string | null;
  current: boolean;
  unitPriceMinor: number;
}

export interface VendorPrices {
  /** "Today" on the workspace's calendar. */
  today: string;
  items: VendorPrice[];
}
