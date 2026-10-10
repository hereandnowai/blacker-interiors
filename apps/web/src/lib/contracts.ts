/**
 * Contracts as the API returns them (`GET /contracts/:id`). Every figure in here was worked out by the engine on
 * the server when the quote was accepted; amounts ending in `Minor` are whole minor units of the contract's
 * currency.
 */
export const CONTRACT_STATUSES = ["draft", "sent", "signed", "cancelled"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_STEPS = ["send", "sign", "cancel", "edit", "delete"] as const;
export type ContractStep = (typeof CONTRACT_STEPS)[number];

/** A contract in a list (`GET /projects/:id/contracts`). */
export interface ContractSummary {
  id: string;
  number: string;
  title: string | null;
  status: ContractStatus;
  projectId: string;
  quoteId: string;
  quoteNumber: string;
  quoteVersionNo: number;
  currency: string;
  totalMinor: number;
  createdAt: string;
  signedAt: string | null;
}

export interface Contract extends ContractSummary {
  /** The workspace's time zone, for showing when things happened. */
  timezone: string;
  value: {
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
  schedule: { label: string; percent: string; amountMinor: number }[];
  retentionPercent: string;
  amountInWords: string;
  /** What the person may do to the contract now. */
  actions: ContractStep[];
  history: {
    createdBy: string | null;
    sentAt: string | null;
    sentBy: string | null;
    signedByName: string | null;
    signedRecordedBy: string | null;
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancelReason: string | null;
  };
}

/** The colour a status is shown in. */
export const CONTRACT_STATUS_TONE: Record<ContractStatus, "neutral" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  sent: "warn",
  signed: "good",
  cancelled: "bad",
};
