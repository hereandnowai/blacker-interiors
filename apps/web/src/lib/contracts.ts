/**
 * Contracts as the API returns them (`GET /contracts/:id`). Every figure in here was worked out by the engine on
 * the server when the quote was accepted; amounts ending in `Minor` are whole minor units of the contract's
 * currency.
 */
export const CONTRACT_STATUSES = ["draft", "sent", "signed", "cancelled"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_STEPS = ["send", "sign", "cancel", "edit", "delete", "attach", "release"] as const;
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

/** A contract's wording: sections of clauses in plain text, which may name merge fields (`{{client.name}}`). */
export interface ContractWording {
  sections: { heading: string; clauses: string[] }[];
}

/** A wording that new contracts start from (`GET /contract-templates`). */
export interface ContractTemplate {
  id: string;
  name: string;
  isDefault: boolean;
  content: ContractWording;
  updatedAt: string;
}

/** A clause of the workspace's library (`GET /contract-clauses`). */
export interface ContractClause {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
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
  /** The wording as it is kept, and as it reads with its merge fields filled in. The same once it has gone out. */
  document: ContractWording;
  documentMerged: ContractWording;
  mergedAt: string | null;
  /** Every merge field with what it gives for this contract; null when it has nothing to give yet. */
  mergeFields: { name: string; value: string | null }[];
  documentIssues: { unknown: string[]; empty: string[] };
  /** The signed copies that were uploaded (a scan, or photographs of the pages), oldest first. */
  signedCopies: {
    id: string;
    fileName: string;
    contentType: string;
    bytes: number;
    sha256: string;
    uploadedAt: string;
    uploadedBy: string | null;
  }[];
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
    retentionReleasedAt: string | null;
    retentionReleasedBy: string | null;
  };
}

/** The colour a status is shown in. */
export const CONTRACT_STATUS_TONE: Record<ContractStatus, "neutral" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  sent: "warn",
  signed: "good",
  cancelled: "bad",
};
