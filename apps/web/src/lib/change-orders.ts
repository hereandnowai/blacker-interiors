/**
 * Change orders as the API returns them (`GET /contracts/:id/change-orders`). Every figure was worked out by the
 * engine on the server; amounts ending in `Minor` are whole minor units of the contract's currency.
 */
export type ChangeOrderStatus = "draft" | "signed";
export type ChangeEffect = "add" | "remove";

export interface ChangeOrder {
  id: string;
  /** "CO-1": counted per contract. */
  number: string;
  title: string;
  status: ChangeOrderStatus;
  contractId: string;
  currency: string;
  /** The lines as they were typed; `amount` is in major units. */
  lines: { description: string; amount: string; effect: ChangeEffect }[];
  /** What it does to the contract's value; below nothing when it takes off more than it adds. */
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
  totalMinor: number;
  valueBeforeMinor: number;
  valueAfterMinor: number;
  history: {
    createdAt: string;
    createdBy: string | null;
    signedAt: string | null;
    signedByName: string | null;
    signedRecordedBy: string | null;
  };
  actions: ("edit" | "delete" | "sign")[];
}

export interface ChangeOrderList {
  items: ChangeOrder[];
  canAdd: boolean;
}

/** How many empty lines a form offers beyond the ones that are filled in. */
export const CHANGE_ORDER_SPARE_LINES = 3;
