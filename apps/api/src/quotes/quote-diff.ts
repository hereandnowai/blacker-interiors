import type { QuoteVersionView } from "./quote-model.js";

/**
 * What changed between two versions of a quote (PRD M8, "versioning with diff"). Pure: it compares two views that
 * the engine has already worked out, and adds nothing up itself. Rooms and lines are matched by the key they keep
 * across saves and versions, so a renamed or re-priced line is "changed", not removed and added. A line moved to
 * another room shows as removed there and added here.
 */
export type Change = "same" | "changed" | "added" | "removed";

export interface Pair<T> {
  before: T | null;
  after: T | null;
}

export interface LineDiff {
  change: Change;
  description: Pair<string>;
  quantity: Pair<string>;
  unit: Pair<string>;
  rate: Pair<string>;
  amountMinor: Pair<number>;
  /** The typed fields that differ, by name; empty unless the line is "changed". */
  fields: string[];
}

export interface SectionDiff {
  change: Change;
  title: Pair<string>;
  subtotalMinor: Pair<number>;
  lines: LineDiff[];
}

export interface QuoteDiff {
  /** The header fields that differ: dates, references, rounding, discount, place of supply, notes. */
  header: { field: string; before: string | null; after: string | null }[];
  sections: SectionDiff[];
  totals: {
    grossMinor: Pair<number>;
    discountMinor: Pair<number>;
    totalMinor: Pair<number>;
    taxMinor: Pair<number>;
    payableMinor: Pair<number>;
  };
  /** True when the payment schedule, the terms or the materials table differ at all. */
  schedule: boolean;
  terms: boolean;
  materials: boolean;
}

type Section = QuoteVersionView["sections"][number];
type Line = Section["lines"][number];

const discountText = (d: { kind: "percent" | "amount"; value: string } | null): string | null =>
  d === null ? null : d.kind === "percent" ? `${d.value}%` : d.value;

/** The typed fields of a line, as text, in the order they are reported. */
const typed = (line: Line): Record<string, string | null> => ({
  description: line.description,
  kind: line.kind,
  serial: line.serial === null ? null : String(line.serial),
  width: line.width,
  height: line.height,
  depth: line.depth,
  measure: line.measure,
  quantity: line.statedQuantity,
  unit: line.unit,
  rate: line.kind === "lump_sum" ? null : line.rate,
  amount: line.lumpSum,
  formula: line.formula,
  discount: discountText(line.discount),
  taxCode: line.taxCode,
});

function lineDiff(before: Line | null, after: Line | null): LineDiff {
  const a = before ? typed(before) : null;
  const b = after ? typed(after) : null;
  const fields = a && b ? Object.keys(b).filter((key) => a[key] !== b[key]) : [];
  const moved = before && after ? before.amountMinor !== after.amountMinor : false;
  return {
    change: !before ? "added" : !after ? "removed" : fields.length > 0 || moved ? "changed" : "same",
    description: { before: before?.description ?? null, after: after?.description ?? null },
    quantity: { before: before?.quantity ?? null, after: after?.quantity ?? null },
    unit: { before: before?.unit ?? null, after: after?.unit ?? null },
    rate: { before: a?.rate ?? null, after: b?.rate ?? null },
    amountMinor: { before: before?.amountMinor ?? null, after: after?.amountMinor ?? null },
    fields,
  };
}

function sectionDiff(before: Section | null, after: Section | null): SectionDiff {
  const old = new Map((before?.lines ?? []).map((line) => [line.lineage, line]));
  const kept = new Set<string>();
  const lines = (after?.lines ?? []).map((line) => {
    const match = old.get(line.lineage) ?? null;
    if (match) kept.add(line.lineage);
    return lineDiff(match, line);
  });
  for (const line of before?.lines ?? []) if (!kept.has(line.lineage)) lines.push(lineDiff(line, null));
  const own =
    before && after
      ? before.title !== after.title ||
        before.serial !== after.serial ||
        discountText(before.discount) !== discountText(after.discount) ||
        before.subtotalMinor !== after.subtotalMinor
      : false;
  return {
    change: !before
      ? "added"
      : !after
        ? "removed"
        : own || lines.some((l) => l.change !== "same")
          ? "changed"
          : "same",
    title: { before: before?.title ?? null, after: after?.title ?? null },
    subtotalMinor: { before: before?.subtotalMinor ?? null, after: after?.subtotalMinor ?? null },
    lines,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function diffVersions(before: QuoteVersionView, after: QuoteVersionView): QuoteDiff {
  const header = (
    [
      ["issueDate", before.issueDate, after.issueDate],
      ["validUntil", before.validUntil, after.validUntil],
      ["reference", before.reference, after.reference],
      ["planReference", before.planReference, after.planReference],
      ["placeOfSupply", before.placeOfSupply, after.placeOfSupply],
      ["rounding", before.rounding, after.rounding],
      ["discount", discountText(before.discount), discountText(after.discount)],
      ["notes", before.notes, after.notes],
    ] as [string, string | null, string | null][]
  )
    .filter(([, a, b]) => a !== b)
    .map(([field, a, b]) => ({ field, before: a, after: b }));

  const old = new Map(before.sections.map((section) => [section.lineage, section]));
  const kept = new Set<string>();
  const sections = after.sections.map((section) => {
    const match = old.get(section.lineage) ?? null;
    if (match) kept.add(section.lineage);
    return sectionDiff(match, section);
  });
  for (const section of before.sections)
    if (!kept.has(section.lineage)) sections.push(sectionDiff(section, null));

  const pair = (a: number, b: number): Pair<number> => ({ before: a, after: b });
  return {
    header,
    sections,
    totals: {
      grossMinor: pair(before.totals.grossMinor, after.totals.grossMinor),
      discountMinor: pair(before.totals.discountMinor, after.totals.discountMinor),
      totalMinor: pair(before.totals.totalMinor, after.totals.totalMinor),
      taxMinor: pair(before.tax?.taxMinor ?? 0, after.tax?.taxMinor ?? 0),
      payableMinor: pair(before.totals.payableRoundedMinor, after.totals.payableRoundedMinor),
    },
    schedule: !same(
      before.schedule.map((m) => [m.label, m.percent]),
      after.schedule.map((m) => [m.label, m.percent]),
    ),
    terms: !same(before.terms, after.terms),
    materials: !same(before.materials, after.materials),
  };
}
