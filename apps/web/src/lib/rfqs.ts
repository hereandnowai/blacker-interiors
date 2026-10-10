import type { OrderStatus } from "@/lib/orders";

/**
 * Requests for prices as the API returns them (`GET /rfqs`, `GET /rfqs/:id`). Every amount was worked out by the
 * engine on the server; amounts ending in `Minor` are whole minor units of the request's currency.
 */
export const RFQ_STATUSES = ["open", "closed"] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

export interface RfqSummary {
  id: string;
  number: string;
  status: RfqStatus;
  project: { id: string; name: string } | null;
  currency: string;
  neededBy: string | null;
  createdAt: string;
  lineCount: number;
  vendorCount: number;
  answeredCount: number;
}

export interface RfqLine {
  id: string;
  catalogItemId: string;
  description: string;
  unit: string;
  quantity: string;
}

export interface RfqOffer {
  lineId: string;
  priceMinor: number;
  packSize: string;
  packLabel: string | null;
  /** The whole packs that cover what is needed, and what they come to. */
  packs: string;
  amountMinor: number;
  lowest: boolean;
}

export interface RfqAsked {
  id: string;
  vendor: { id: string; name: string };
  status: "asked" | "answered" | "declined";
  answeredOn: string | null;
  leadDays: number | null;
  note: string | null;
  offers: RfqOffer[];
  totalMinor: number | null;
  complete: boolean;
  cheapest: boolean;
  order: { id: string; number: string | null; status: OrderStatus } | null;
  canOrder: boolean;
}

export interface Rfq extends RfqSummary {
  notes: string | null;
  lines: RfqLine[];
  vendors: RfqAsked[];
  actions: ("ask" | "answer" | "order" | "close" | "reopen" | "delete")[];
}

/** How many empty lines the form offers beyond the ones that are filled in, and the most a request takes. */
export const RFQ_SPARE_LINES = 4;
export const RFQ_LINES_MAX = 50;
export const RFQ_VENDORS_MAX = 10;
