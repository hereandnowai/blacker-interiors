import { dec } from "./decimal.js";
import { moneyFromDecimal, moneyToDecimal, subMoney, sumMoney, type Money } from "./money.js";
import type { MissingPart, QuoteInput, QuoteResult } from "./quote.js";

/**
 * Warnings on a quote (PRD M8, ADR-0004): things that are probably mistakes, found by plain rules. A warning never
 * changes a figure and is shown next to what it is about so that a person can decide. Only an unfinished line of a
 * draft (`incomplete_line`) is more than advice: whoever issues quotes refuses one that still has such a line.
 * No AI is involved (CLAUDE.md).
 */
export type QuoteWarning =
  /** The quantity stated on a line is not what its measurements give. */
  | { code: "area_mismatch"; lineId: string; measured: string; stated: string }
  /** A line that charges nothing. */
  | { code: "zero_amount"; lineId: string }
  /** A line of a draft that cannot be worked out yet, and what it lacks; it counts for nothing until then. */
  | { code: "incomplete_line"; lineId: string; missing: MissingPart }
  /** Serial numbers that are missing between the first and the last. */
  | { code: "serial_gap"; missing: number[] }
  /** A serial number that comes before a smaller one. */
  | { code: "serial_order"; serial: number; before: number }
  /** A serial number used twice. */
  | { code: "serial_duplicate"; serial: number }
  /** A line charges for something the terms say is extra or the customer's job. */
  | { code: "term_conflict"; lineId: string; keywords: string[]; term: string }
  /** The quote and the floor plan it was made from name different references. */
  | { code: "reference_mismatch"; quote: string; plan: string }
  /** A line's margin, or the whole quote's, is below the workspace's limit. `lineId` is null for the quote. */
  | { code: "low_margin"; lineId: string | null; marginPercent: string; limitPercent: string };

export interface WarningOptions {
  /** The quote's terms, one entry per printed line or bullet. */
  terms?: readonly string[];
  /** Words that name work a term may exclude (P2-Q9). Matched at the start of a word, in any case. */
  conflictKeywords?: readonly string[];
  /** Words in a term that say the work is not part of the price. */
  exclusionMarkers?: readonly string[];
  /** The reference printed on the quote and the one on the floor plan it was made from. */
  quoteReference?: string | null;
  planReference?: string | null;
  /** What each line costs the firm, by line id, in major units; lines without a cost are left out of margin checks. */
  costs?: Readonly<Record<string, string>>;
  /** Margin limits in percent; no margin warnings without them. */
  lineMarginPercent?: string;
  quoteMarginPercent?: string;
}

export const DEFAULT_CONFLICT_KEYWORDS = [
  "granite",
  "civil",
  "electrical",
  "plumbing",
  "transport",
  "unloading",
];
export const DEFAULT_EXCLUSION_MARKERS = [
  "extra",
  "customer's scope",
  "customer scope",
  "client's scope",
  "client scope",
  "not included",
  "excluded",
];

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The typographic apostrophe is the same letter as the plain one for our purposes. */
const plain = (text: string): string => text.replace(/[‘’]/g, "'").toLowerCase();
const startsWord = (text: string, word: string): boolean =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escape(plain(word))}`, "u").test(plain(text));

function serialWarnings(input: QuoteInput): QuoteWarning[] {
  // The numbers down the left of the page: a section's, or its lines' own when the section has none.
  const serials: number[] = [];
  for (const section of input.sections) {
    if (section.serial != null) serials.push(section.serial);
    for (const line of section.lines) if (line.serial != null) serials.push(line.serial);
  }
  const out: QuoteWarning[] = [];
  const seen = new Set<number>();
  for (const serial of serials) {
    if (seen.has(serial)) out.push({ code: "serial_duplicate", serial });
    seen.add(serial);
  }
  if (serials.length > 0) {
    const first = Math.min(...serials);
    const last = Math.max(...serials);
    const missing: number[] = [];
    for (let n = first + 1; n < last && missing.length < 50; n++) if (!seen.has(n)) missing.push(n);
    if (missing.length > 0) out.push({ code: "serial_gap", missing });
  }
  serials.forEach((serial, i) => {
    const later = serials.slice(i + 1).filter((s) => s < serial);
    if (later.length > 0) out.push({ code: "serial_order", serial, before: Math.min(...later) });
  });
  return out;
}

/** Margin as a percentage of the price, two decimals; null when nothing is charged. */
function margin(price: Money, cost: Money): string | null {
  if (price.minor <= 0n) return null;
  return moneyToDecimal(subMoney(price, cost)).mul(dec("100")).div(moneyToDecimal(price), 2).toString();
}

/** Every warning on a quote, in the order the rules are listed in the PRD, lines in page order within a rule. */
export function quoteWarnings(
  input: QuoteInput,
  result: QuoteResult,
  options: WarningOptions = {},
): QuoteWarning[] {
  const out: QuoteWarning[] = [];
  const lines = input.sections.flatMap((section, s) =>
    section.lines.map((line, l) => ({ line, computed: result.sections[s]?.lines[l] })),
  );

  // First what has to be finished before the quote can go out; then what is probably a mistake.
  for (const { line, computed } of lines)
    if (computed?.missing) out.push({ code: "incomplete_line", lineId: line.id, missing: computed.missing });
  for (const { line, computed } of lines) {
    if (computed?.measuredQuantity != null && computed.quantity != null) {
      if (!dec(computed.measuredQuantity).eq(dec(computed.quantity)))
        out.push({
          code: "area_mismatch",
          lineId: line.id,
          measured: computed.measuredQuantity,
          stated: computed.quantity,
        });
    }
  }
  // A line that is not complete yet is said to be that, not "charges nothing".
  for (const { line, computed } of lines)
    if (computed?.amount.minor === 0n && !computed.missing)
      out.push({ code: "zero_amount", lineId: line.id });

  out.push(...serialWarnings(input));

  const keywords = options.conflictKeywords ?? DEFAULT_CONFLICT_KEYWORDS;
  const markers = options.exclusionMarkers ?? DEFAULT_EXCLUSION_MARKERS;
  const exclusions = (options.terms ?? []).filter((term) =>
    markers.some((m) => plain(term).includes(plain(m))),
  );
  for (const { line, computed } of lines) {
    if (!computed || computed.amount.minor === 0n) continue;
    for (const term of exclusions) {
      const shared = keywords.filter((k) => startsWord(line.description, k) && startsWord(term, k));
      if (shared.length > 0) {
        out.push({ code: "term_conflict", lineId: line.id, keywords: shared, term: term.trim() });
        break; // one warning per line is enough to send someone to the terms
      }
    }
  }

  const quoteRef = options.quoteReference?.replace(/\s+/g, "").toLowerCase() ?? "";
  const planRef = options.planReference?.replace(/\s+/g, "").toLowerCase() ?? "";
  if (quoteRef !== "" && planRef !== "" && quoteRef !== planRef) {
    out.push({
      code: "reference_mismatch",
      quote: options.quoteReference?.trim() ?? "",
      plan: options.planReference?.trim() ?? "",
    });
  }

  const costs = options.costs ?? {};
  const costed: { price: Money; cost: Money }[] = [];
  for (const { line, computed } of lines) {
    const text = costs[line.id];
    if (!computed || text === undefined) continue;
    const cost = moneyFromDecimal(text, result.currency);
    costed.push({ price: computed.amount, cost });
    const percent = margin(computed.amount, cost);
    if (
      percent !== null &&
      options.lineMarginPercent !== undefined &&
      dec(percent).cmp(dec(options.lineMarginPercent)) < 0
    ) {
      out.push({
        code: "low_margin",
        lineId: line.id,
        marginPercent: percent,
        limitPercent: options.lineMarginPercent,
      });
    }
  }
  if (costed.length > 0 && options.quoteMarginPercent !== undefined) {
    // Only the lines whose cost is known: a quote's margin over a few known costs would flatter it.
    const percent = margin(
      sumMoney(
        costed.map((c) => c.price),
        result.currency,
      ),
      sumMoney(
        costed.map((c) => c.cost),
        result.currency,
      ),
    );
    if (percent !== null && dec(percent).cmp(dec(options.quoteMarginPercent)) < 0)
      out.push({
        code: "low_margin",
        lineId: null,
        marginPercent: percent,
        limitPercent: options.quoteMarginPercent,
      });
  }
  return out;
}
