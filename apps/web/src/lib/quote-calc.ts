import {
  CalcError,
  computeQuote,
  DEFAULT_CONFLICT_KEYWORDS,
  micrometresToMillimetres,
  quoteWarnings,
  toMicrometres,
  type AreaUnit,
  type LengthUnit,
  type LineInput,
  type QuoteInput,
  type QuoteResult,
  type QuoteWarning,
  type TaxContext,
} from "@designos/calc";
import type { QuoteTemplateContent, QuoteWarningView } from "@/lib/quotes";

/**
 * The quote editor's preview: the same engine the server uses, run in the browser on what is being typed, so the
 * totals and warnings follow every keystroke without a round trip. What is saved is worked out again by the server,
 * which is the one that counts. Measurements go to the engine the way the server stores them (millimetres), so the
 * two always agree.
 */
export interface DraftDiscount {
  kind: "" | "percent" | "amount";
  value: string;
}

export interface DraftLine {
  key: string;
  description: string;
  kind: "measured" | "count" | "running_length" | "lump_sum" | "formula";
  serial: string;
  width: string;
  height: string;
  depth: string;
  measure: string;
  quantity: string;
  unit: string;
  rate: string;
  amount: string;
  formula: string;
  discount: DraftDiscount;
  taxCode: string;
  catalogItemId: string;
  /** The key the API gave the line, sent back so that versions can be compared; empty for a new line. */
  lineage: string;
}

export interface DraftSection {
  key: string;
  lineage: string;
  title: string;
  serial: string;
  discount: DraftDiscount;
  lines: DraftLine[];
}

export interface Draft {
  title: string;
  reference: string;
  planReference: string;
  issueDate: string;
  validUntil: string;
  placeOfSupply: string;
  rounding: "none" | "unit";
  notes: string;
  discount: DraftDiscount;
  schedule: { key: string; label: string; percent: string }[];
  terms: { key: string; heading: string; items: string }[];
  materials: { key: string; label: string; value: string }[];
  sections: DraftSection[];
}

export interface QuoteFrame {
  currency: string;
  lengthUnit: string;
  areaUnit: string;
  quantityPrecision: number;
  taxContext: Record<string, unknown>;
  /** Extra words for the term warnings: the tags of the workspace's catalogue. */
  keywords: readonly string[];
}

const LENGTHS: readonly string[] = ["mm", "cm", "m", "in", "ft"];
const filled = (text: string): boolean => text.trim() !== "";
const orNull = (text: string): string | null => (filled(text) ? text.trim() : null);
const discountOf = (d: DraftDiscount): { kind: "percent" | "amount"; value: string } | null =>
  d.kind !== "" && filled(d.value) ? { kind: d.kind, value: d.value.trim() } : null;
const serialOf = (text: string): number | null =>
  /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : null;

/** The draft as the content the API takes (`PUT /quotes/:id`): empty fields left out as null. */
export function draftToContent(draft: Draft): Record<string, unknown> {
  return {
    title: orNull(draft.title),
    reference: orNull(draft.reference),
    planReference: orNull(draft.planReference),
    issueDate: orNull(draft.issueDate),
    validUntil: orNull(draft.validUntil),
    placeOfSupply: orNull(draft.placeOfSupply),
    rounding: draft.rounding,
    notes: orNull(draft.notes),
    discount: discountOf(draft.discount),
    schedule: draft.schedule
      .filter((m) => filled(m.label) || filled(m.percent))
      .map((m) => ({ label: m.label.trim(), percent: m.percent.trim() })),
    terms: draft.terms
      .map((g) => ({
        heading: g.heading.trim(),
        items: g.items
          .split("\n")
          .map((i) => i.trim())
          .filter((i) => i !== ""),
      }))
      .filter((g) => g.heading !== "" || g.items.length > 0),
    materials: draft.materials
      .filter((m) => filled(m.label) || filled(m.value))
      .map((m) => ({ label: m.label.trim(), value: m.value.trim() })),
    sections: draft.sections.map((section) => ({
      title: section.title.trim(),
      serial: serialOf(section.serial),
      discount: discountOf(section.discount),
      lineage: orNull(section.lineage),
      lines: section.lines.map((line) => ({
        description: line.description.trim(),
        kind: line.kind,
        serial: serialOf(line.serial),
        width: orNull(line.width),
        height: orNull(line.height),
        depth: orNull(line.depth),
        measure: orNull(line.measure),
        quantity: orNull(line.quantity),
        unit: orNull(line.unit),
        rate: line.kind === "lump_sum" ? null : orNull(line.rate),
        amount: line.kind === "lump_sum" ? orNull(line.amount) : null,
        formula: line.kind === "formula" ? orNull(line.formula) : null,
        discount: discountOf(line.discount),
        taxCode: orNull(line.taxCode),
        catalogItemId: orNull(line.catalogItemId),
        lineage: orNull(line.lineage),
      })),
    })),
  };
}

/** The draft as the engine's input. A measurement that is not a number is passed as typed, for the engine to refuse. */
export function draftToInput(draft: Draft, frame: QuoteFrame): QuoteInput {
  const unit = (LENGTHS.includes(frame.lengthUnit) ? frame.lengthUnit : "mm") as LengthUnit;
  const mm = (typed: string): string | undefined => {
    if (!filled(typed)) return undefined;
    try {
      return micrometresToMillimetres(toMicrometres(typed.trim(), unit));
    } catch {
      return typed.trim();
    }
  };
  const tax = { ...frame.taxContext } as unknown as TaxContext;
  if (tax.supplierState) tax.placeOfSupply = orNull(draft.placeOfSupply) ?? tax.supplierState;
  const documentDiscount = discountOf(draft.discount);
  return {
    currency: frame.currency,
    lengthUnit: "mm",
    formulaLengthUnit: unit,
    areaUnit: (frame.areaUnit === "sqft" ? "sqft" : "sqm") satisfies AreaUnit,
    quantityPrecision: frame.quantityPrecision,
    // As the server does for a draft: a line that is not complete yet counts for nothing and is listed.
    incomplete: "blank",
    rounding: { to: draft.rounding },
    ...(documentDiscount ? { discount: documentDiscount } : {}),
    ...(tax.regime !== "none" ? { tax } : {}),
    schedule: draft.schedule
      .filter((m) => filled(m.label) || filled(m.percent))
      .map((m, i) => ({ id: String(i), percent: m.percent.trim() })),
    sections: draft.sections.map((section, s) => {
      const sectionDiscount = discountOf(section.discount);
      return {
        id: String(s),
        serial: serialOf(section.serial),
        title: section.title,
        ...(sectionDiscount ? { discount: sectionDiscount } : {}),
        lines: section.lines.map((line, l): LineInput => {
          const width = mm(line.width);
          const height = mm(line.height);
          const depth = mm(line.depth);
          const lineDiscount = discountOf(line.discount);
          return {
            id: `${String(s)}:${String(l)}`,
            serial: serialOf(line.serial),
            description: line.description,
            kind: line.kind,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
            ...(depth !== undefined ? { depth } : {}),
            ...(filled(line.measure) ? { measure: line.measure as NonNullable<LineInput["measure"]> } : {}),
            ...(filled(line.quantity) ? { quantity: line.quantity.trim() } : {}),
            ...(filled(line.unit) ? { unit: line.unit } : {}),
            ...(line.kind !== "lump_sum" && filled(line.rate) ? { rate: line.rate.trim() } : {}),
            ...(line.kind === "lump_sum" && filled(line.amount) ? { amount: line.amount.trim() } : {}),
            ...(line.kind === "formula" && filled(line.formula) ? { formula: line.formula.trim() } : {}),
            ...(lineDiscount ? { discount: lineDiscount } : {}),
            ...(filled(line.taxCode) ? { taxCode: line.taxCode.trim() } : {}),
          };
        }),
      };
    }),
  };
}

/** A warning of the engine as the screens show one: with the section and line it is about, counted from zero. */
function warningView(w: QuoteWarning): QuoteWarningView {
  const lineId = "lineId" in w ? w.lineId : null;
  const [section, line] = (lineId ?? "").split(":").map((n) => Number(n));
  const { code, ...rest } = w;
  const details: Record<string, unknown> = { ...rest };
  delete details.lineId;
  delete details.keywords;
  return {
    ...(details as Omit<QuoteWarningView, "code" | "at">),
    code,
    at: lineId?.includes(":") ? { section: section ?? 0, line: line ?? 0 } : null,
  };
}

export type Preview =
  | { ok: true; result: QuoteResult; warnings: QuoteWarningView[] }
  /** The engine could not work the draft out: which problem, and where when it is about a line or a section. */
  | { ok: false; problem: string; section: number | null; line: number | null };

export function previewDraft(draft: Draft, frame: QuoteFrame): Preview {
  const input = draftToInput(draft, frame);
  try {
    const result = computeQuote(input);
    const warnings = quoteWarnings(input, result, {
      terms: draft.terms.flatMap((g) => g.items.split("\n")),
      conflictKeywords: [...new Set([...DEFAULT_CONFLICT_KEYWORDS, ...frame.keywords])],
      quoteReference: draft.reference,
      planReference: draft.planReference,
    });
    return { ok: true, result, warnings: warnings.map(warningView) };
  } catch (err) {
    if (!(err instanceof CalcError)) return { ok: false, problem: "generic", section: null, line: null };
    const [section, line] = err.lineId.split(":").map((n) => Number(n));
    if (err.lineId.includes(":"))
      return { ok: false, problem: err.code, section: section ?? null, line: line ?? null };
    return {
      ok: false,
      problem: err.code,
      section: /^\d+$/.test(err.lineId) ? Number(err.lineId) : null,
      line: null,
    };
  }
}

/** A catalogue item as the picker offers it, with what it sells for on the quote's date (major units), if anything. */
export interface CatalogueChoice {
  id: string;
  code: string | null;
  name: string;
  pricing: "area" | "running_length" | "unit" | "lump_sum" | "formula";
  unit: string;
  measure: string | null;
  formula: string | null;
  taxCode: string | null;
  rate: string | null;
}

const noDiscount = (): DraftDiscount => ({ kind: "", value: "" });
const draftDiscount = (d: { kind: "percent" | "amount"; value: string } | null): DraftDiscount =>
  d ? { kind: d.kind, value: d.value } : noDiscount();
/** "1350.00" as a person would type it: "1350". Decimals that say something stay. */
const plain = (amount: string | null): string => (amount === null ? "" : amount.replace(/\.0+$/, ""));

export function emptyLine(key: string, description = ""): DraftLine {
  return {
    key,
    description,
    kind: "measured",
    serial: "",
    width: "",
    height: "",
    depth: "",
    measure: "",
    quantity: "",
    unit: "",
    rate: "",
    amount: "",
    formula: "",
    discount: noDiscount(),
    taxCode: "",
    catalogItemId: "",
    lineage: "",
  };
}

/** The line as another kind of line: what the new kind has no use for is emptied, so that nothing stale is saved. */
export function withKind(line: DraftLine, kind: DraftLine["kind"]): DraftLine {
  const sized = kind === "measured" || kind === "formula";
  return {
    ...line,
    kind,
    width: sized || kind === "running_length" ? line.width : "",
    height: sized ? line.height : "",
    depth: sized ? line.depth : "",
    measure: kind === "measured" ? line.measure : "",
    quantity: kind === "lump_sum" ? "" : line.quantity,
    unit: kind === "lump_sum" ? "" : line.unit,
    rate: kind === "lump_sum" ? "" : line.rate,
    amount: kind === "lump_sum" ? line.amount : "",
    formula: kind === "formula" ? line.formula : "",
  };
}

const KIND_OF_PRICING: Record<CatalogueChoice["pricing"], DraftLine["kind"]> = {
  area: "measured",
  running_length: "running_length",
  unit: "count",
  lump_sum: "lump_sum",
  formula: "formula",
};

/** A new line for a catalogue item: its name, how it is priced, its unit and its rate, ready for measurements. */
export function lineFromItem(key: string, item: CatalogueChoice): DraftLine {
  const kind = KIND_OF_PRICING[item.pricing];
  return {
    ...emptyLine(key, item.name),
    kind,
    measure: kind === "measured" ? (item.measure ?? "") : "",
    quantity: kind === "count" ? "1" : "",
    unit: item.unit,
    rate: kind === "lump_sum" ? "" : (item.rate ?? ""),
    amount: kind === "lump_sum" ? (item.rate ?? "") : "",
    formula: kind === "formula" ? (item.formula ?? "") : "",
    taxCode: item.taxCode ?? "",
    catalogItemId: item.id,
  };
}

/** A saved version as a draft to edit. Keys are the saved ids, so a row keeps its place in the page while typing. */
export function draftFromVersion(
  title: string | null,
  v: {
    reference: string | null;
    planReference: string | null;
    issueDate: string | null;
    validUntil: string | null;
    placeOfSupply: string | null;
    rounding: "none" | "unit";
    notes: string | null;
    discount: { kind: "percent" | "amount"; value: string } | null;
    schedule: { label: string; percent: string }[];
    terms: { heading: string; items: string[] }[];
    materials: { label: string; value: string }[];
    sections: {
      id: string;
      lineage: string;
      serial: number | null;
      title: string;
      discount: { kind: "percent" | "amount"; value: string } | null;
      lines: {
        id: string;
        lineage: string;
        serial: number | null;
        description: string;
        kind: DraftLine["kind"];
        width: string | null;
        height: string | null;
        depth: string | null;
        measure: string | null;
        statedQuantity: string | null;
        unit: string | null;
        rate: string | null;
        lumpSum: string | null;
        formula: string | null;
        discount: { kind: "percent" | "amount"; value: string } | null;
        taxCode: string | null;
        catalogItemId: string | null;
      }[];
    }[];
  },
): Draft {
  return {
    title: title ?? "",
    reference: v.reference ?? "",
    planReference: v.planReference ?? "",
    issueDate: v.issueDate ?? "",
    validUntil: v.validUntil ?? "",
    placeOfSupply: v.placeOfSupply ?? "",
    rounding: v.rounding,
    notes: v.notes ?? "",
    discount: draftDiscount(v.discount),
    schedule: v.schedule.map((m, i) => ({ key: `m${String(i)}`, label: m.label, percent: m.percent })),
    terms: v.terms.map((g, i) => ({ key: `t${String(i)}`, heading: g.heading, items: g.items.join("\n") })),
    materials: v.materials.map((m, i) => ({ key: `s${String(i)}`, label: m.label, value: m.value })),
    sections: v.sections.map((section) => ({
      key: section.id,
      lineage: section.lineage,
      title: section.title,
      serial: section.serial === null ? "" : String(section.serial),
      discount: draftDiscount(section.discount),
      lines: section.lines.map((line) => ({
        key: line.id,
        description: line.description,
        kind: line.kind,
        serial: line.serial === null ? "" : String(line.serial),
        width: line.width ?? "",
        height: line.height ?? "",
        depth: line.depth ?? "",
        measure: line.measure ?? "",
        quantity: line.statedQuantity ?? "",
        unit: line.unit ?? "",
        rate: line.kind === "lump_sum" ? "" : plain(line.rate),
        amount: plain(line.lumpSum),
        formula: line.formula ?? "",
        discount: draftDiscount(line.discount),
        taxCode: line.taxCode ?? "",
        catalogItemId: line.catalogItemId ?? "",
        lineage: line.lineage,
      })),
    })),
  };
}

/**
 * The draft with a template added: its rooms and items after the rooms already there, and its payment schedule,
 * terms and materials where the draft has none yet (what was typed is never replaced). `newKey` names the new rows.
 */
export function mergeTemplate(draft: Draft, template: QuoteTemplateContent, newKey: () => string): Draft {
  const sections: DraftSection[] = template.sections.map((section) => ({
    key: newKey(),
    lineage: "",
    title: section.title,
    serial: section.serial == null ? "" : String(section.serial),
    discount: noDiscount(),
    lines: section.lines.map((line) => ({
      ...emptyLine(newKey(), line.description),
      kind: line.kind,
      serial: line.serial == null ? "" : String(line.serial),
      width: line.width ?? "",
      height: line.height ?? "",
      depth: line.depth ?? "",
      measure: line.measure ?? "",
      quantity: line.quantity ?? "",
      unit: line.unit ?? "",
      rate: line.kind === "lump_sum" ? "" : (line.rate ?? ""),
      amount: line.kind === "lump_sum" ? (line.amount ?? "") : "",
      formula: line.formula ?? "",
      taxCode: line.taxCode ?? "",
      catalogItemId: line.catalogItemId ?? "",
    })),
  }));
  return {
    ...draft,
    sections: [...draft.sections, ...sections],
    schedule:
      draft.schedule.length > 0
        ? draft.schedule
        : template.schedule.map((m) => ({ key: newKey(), label: m.label, percent: m.percent })),
    terms:
      draft.terms.length > 0
        ? draft.terms
        : template.terms.map((g) => ({ key: newKey(), heading: g.heading, items: g.items.join("\n") })),
    materials:
      draft.materials.length > 0
        ? draft.materials
        : template.materials.map((m) => ({ key: newKey(), label: m.label, value: m.value })),
  };
}
