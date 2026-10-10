/**
 * Purchase orders as the API returns them (`GET /purchase-orders`, `GET /purchase-orders/:id`). Every amount was
 * worked out by the engine on the server; amounts ending in `Minor` are whole minor units of the order's currency.
 */
export const ORDER_STATUSES = [
  "draft",
  "awaiting_approval",
  "ordered",
  "part_received",
  "received",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_TONE: Record<OrderStatus, "neutral" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  awaiting_approval: "warn",
  ordered: "warn",
  part_received: "warn",
  received: "good",
  cancelled: "bad",
};
export type TaxTreatment = "same_state" | "other_state" | "none";

export interface OrderSummary {
  id: string;
  number: string | null;
  status: OrderStatus;
  vendor: { id: string; name: string };
  project: { id: string; name: string } | null;
  deliverTo: { id: string; name: string } | null;
  currency: string;
  totalMinor: number;
  expectedOn: string | null;
  orderDate: string | null;
  createdAt: string;
}

export interface OrderLine {
  id: string;
  catalogItemId: string;
  description: string;
  unit: string;
  packSize: string;
  packLabel: string | null;
  packs: string;
  priceMinor: number;
  taxRate: string | null;
  amountMinor: number;
  vendorCode: string | null;
}

export interface Order extends OrderSummary {
  timezone: string;
  taxTreatment: TaxTreatment;
  notes: string | null;
  lines: OrderLine[];
  amounts: {
    groups: {
      rate: string | null;
      taxableMinor: number;
      components: { name: string; rate: string; amountMinor: number }[];
    }[];
    taxableMinor: number;
    taxMinor: number;
    roundingMinor: number;
    totalMinor: number;
  };
  approvalLimitMinor: number;
  needsApproval: boolean;
  history: {
    createdBy: string | null;
    requestedAt: string | null;
    requestedBy: string | null;
    returnedNote: string | null;
    approvedAt: string | null;
    approvedBy: string | null;
    orderedAt: string | null;
    orderedBy: string | null;
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancelReason: string | null;
  };
  actions: ("edit" | "delete" | "request" | "order" | "approve" | "return" | "cancel")[];
}

export interface PurchasingSettings {
  settings: { prefixes: { purchase_order: string; goods_receipt: string }; approvalLimit: string | null };
  currency: string;
  approvalLimit: string;
}

/** How many empty lines the order form offers beyond the ones that are filled in. */
export const ORDER_SPARE_LINES = 4;
