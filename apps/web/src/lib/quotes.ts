/**
 * Quotes as the API returns them (`GET /quotes/:id`). Every figure in here was worked out by the engine on the
 * server; amounts ending in `Minor` are whole minor units of the quote's currency. Shared by server components and
 * the editor in the browser, so nothing here may touch the server.
 */
export const QUOTE_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "issued",
  "accepted",
  "declined",
  "expired",
  "superseded",
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_LINE_KINDS = ["measured", "count", "running_length", "lump_sum", "formula"] as const;
export type QuoteLineKind = (typeof QUOTE_LINE_KINDS)[number];

/** The units a quantity is counted in and the ways a measured line multiplies its measurements, as the API has them. */
export const QUANTITY_UNITS = ["sqft", "sqm", "rft", "m", "cft", "cum", "no", "set", "ls"] as const;
export const MEASURES = ["W*H", "W*D", "H*D", "W*H*D"] as const;

export interface QuoteDiscount {
  kind: "percent" | "amount";
  value: string;
}

export interface QuoteLineView {
  id: string;
  serial: number | null;
  description: string;
  kind: QuoteLineKind;
  /** Measurements in the quote's unit of length. */
  width: string | null;
  height: string | null;
  depth: string | null;
  measure: string | null;
  statedQuantity: string | null;
  unit: string | null;
  /** Major units, with all the currency's decimals. */
  rate: string | null;
  lumpSum: string | null;
  formula: string | null;
  discount: QuoteDiscount | null;
  taxCode: string | null;
  catalogItemId: string | null;
  measuredQuantity: string | null;
  quantity: string | null;
  grossMinor: number;
  discountMinor: number;
  amountMinor: number;
  taxRate: string | null;
}

export interface QuoteSectionView {
  id: string;
  serial: number | null;
  title: string;
  discount: QuoteDiscount | null;
  discountMinor: number;
  subtotalMinor: number;
  lines: QuoteLineView[];
}

export interface QuoteWarningView {
  code: string;
  /** The section and line the warning is about, counted from zero; null when it is about the whole quote. */
  at: { section: number; line: number } | null;
  measured?: string;
  stated?: string;
  missing?: number[];
  serial?: number;
  before?: number;
  term?: string;
  quote?: string;
  plan?: string;
  marginPercent?: string;
  limitPercent?: string;
}

export interface QuoteTotals {
  grossMinor: number;
  discountMinor: number;
  discountPercent: string;
  totalMinor: number;
  roundedMinor: number;
  roundingDifferenceMinor: number;
  payableMinor: number;
  payableRoundedMinor: number;
  payableRoundingDifferenceMinor: number;
}

export interface QuoteTaxView {
  regime: string;
  beta: boolean;
  pricesIncludeTax: boolean;
  taxableMinor: number;
  taxMinor: number;
  groups: {
    rate: string;
    taxableMinor: number;
    taxMinor: number;
    components: { name: string; rate: string; amountMinor: number }[];
  }[];
}

export interface QuoteVersionView {
  versionId: string;
  versionNo: number;
  status: QuoteStatus;
  currency: string;
  lengthUnit: string;
  areaUnit: string;
  issueDate: string | null;
  validUntil: string | null;
  reference: string | null;
  planReference: string | null;
  notes: string | null;
  rounding: "none" | "unit";
  quantityPrecision: number;
  /** The tax context of the quote (a `TaxContext` of the engine), for the editor's preview. */
  taxContext: Record<string, unknown>;
  discount: QuoteDiscount | null;
  placeOfSupply: string | null;
  schedule: { label: string; percent: string; amountMinor: number }[];
  terms: { heading: string; items: string[] }[];
  materials: { label: string; value: string }[];
  sections: QuoteSectionView[];
  totals: QuoteTotals;
  tax: QuoteTaxView | null;
  warnings: QuoteWarningView[];
}

export interface Quote {
  id: string;
  number: string;
  title: string | null;
  projectId: string;
  editable: boolean;
  amountInWords: string;
  /** Extra words the term warnings look for (the catalogue's tags), for the editor's preview. */
  warningKeywords: string[];
  version: QuoteVersionView;
}

export interface QuoteSummary {
  id: string;
  number: string;
  title: string | null;
  projectId: string;
  createdAt: string;
  latest: {
    versionNo: number;
    status: QuoteStatus;
    currency: string;
    totalMinor: number;
    payableMinor: number;
    warningCount: number;
    issueDate: string | null;
    validUntil: string | null;
    updatedAt: string;
  };
}

/** The colour a status is shown in. */
export const STATUS_TONE: Record<QuoteStatus, "neutral" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  pending_approval: "warn",
  approved: "good",
  issued: "good",
  accepted: "good",
  declined: "bad",
  expired: "bad",
  superseded: "neutral",
};
