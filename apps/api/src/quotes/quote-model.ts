import {
  CalcError,
  computeQuote,
  currencyExponent,
  dec,
  fromMicrometres,
  micrometresToMillimetres,
  millimetresToMicrometres,
  moneyFromDecimal,
  moneyToFixed,
  quoteWarnings,
  toMicrometres,
  DEFAULT_CONFLICT_KEYWORDS,
  type AreaUnit,
  type LengthUnit,
  type LineInput,
  type Money,
  type QuoteInput,
  type QuoteResult,
  type QuoteWarning,
  type TaxContext,
  type TaxRegime,
} from "@designos/calc";
import type { QuoteContent, QuoteLineContent, QuoteTemplateContent } from "@designos/config";
import type { QuoteHeader, QuoteVersionRow, StoredLine, StoredSection } from "@designos/db";

/**
 * Between what a person types on a quote, what the database keeps, and what the engine works out (Phase 2 S5).
 * Pure functions: nothing here reads the database or the clock, and no figure is computed here, only passed to and
 * from `packages/calc`. Measurements are typed in the quote's unit of length and stored in millimetres; rates and
 * amounts are typed in major units and stored in minor units.
 */
export class QuoteContentError extends Error {
  constructor(
    readonly code: string,
    /** Where: the section and line counted from zero, and the field, when the problem is that precise. */
    readonly at: { section?: number; line?: number; field?: string },
    message: string,
  ) {
    super(message);
  }
}

const LENGTH_UNITS: readonly string[] = ["mm", "cm", "m", "in", "ft"];
const AREA_UNITS: readonly string[] = ["sqft", "sqm"];

export const asLengthUnit = (unit: string): LengthUnit =>
  LENGTH_UNITS.includes(unit) ? (unit as LengthUnit) : "mm";
export const asAreaUnit = (unit: string): AreaUnit =>
  AREA_UNITS.includes(unit) ? (unit as AreaUnit) : "sqm";

const REGIMES: Readonly<Record<string, TaxRegime>> = {
  in_gst: "in-gst",
  ae_vat: "ae-vat",
  sa_vat: "sa-vat",
  gb_vat: "gb-vat",
  eu_vat: "eu-vat",
  us_sales_tax: "us-sales-tax",
};

/**
 * The tax context of a quote from the workspace's tax profile. The place of supply is the firm's own state unless
 * the quote names another (India: the same state means CGST and SGST, another state IGST).
 */
export function taxContextFromProfile(
  profile: Record<string, unknown>,
  placeOfSupply: string | null,
): TaxContext {
  const regime = REGIMES[typeof profile.regime === "string" ? profile.regime : ""] ?? "none";
  const rate = profile.defaultRatePct;
  const supplierState = typeof profile.supplierState === "string" ? profile.supplierState : undefined;
  return {
    regime,
    pricesIncludeTax: profile.inclusive === true,
    defaultRate: typeof rate === "number" || typeof rate === "string" ? String(rate) : "0",
    ...(supplierState ? { supplierState, placeOfSupply: placeOfSupply ?? supplierState } : {}),
    ...(profile.registered === false ? { registered: false } : {}),
  };
}

/** Major units as typed to minor units; more decimals than the currency has is a mistake, not something to round. */
function toMinor(text: string, currency: string, at: QuoteContentError["at"]): number {
  const decimals = text.includes(".") ? (text.split(".")[1]?.length ?? 0) : 0;
  if (decimals > currencyExponent(currency)) {
    throw new QuoteContentError(
      "too_many_decimals",
      at,
      `${currency} has ${String(currencyExponent(currency))} decimals`,
    );
  }
  const minor = moneyFromDecimal(text, currency).minor;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    throw new QuoteContentError("amount_too_large", at, "The amount is too large");
  return Number(minor);
}

const present = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined;

/** What was typed, ready to be stored. `costs` gives the cost per unit of the catalogue items the lines name. */
export function toStored(
  content: QuoteContent,
  o: { currency: string; lengthUnit: LengthUnit; costs?: ReadonlyMap<string, number> },
): StoredSection[] {
  // A key belongs to one room or line: a second use of it (a copied row) gets a key of its own.
  const used = new Set<string>();
  const own = (lineage: string | null | undefined): string | null => {
    if (!lineage || used.has(lineage)) return null;
    used.add(lineage);
    return lineage;
  };
  return content.sections.map((section, s) => ({
    serial: section.serial ?? null,
    title: section.title,
    discount: section.discount ?? null,
    lineage: own(section.lineage),
    lines: section.lines.map((line: QuoteLineContent, l): StoredLine => {
      const mm = (value: string | null | undefined): string | null =>
        present(value) ? micrometresToMillimetres(toMicrometres(value, o.lengthUnit)) : null;
      return {
        serial: line.serial ?? null,
        description: line.description,
        kind: line.kind,
        widthMm: mm(line.width),
        heightMm: mm(line.height),
        depthMm: mm(line.depth),
        measure: line.measure ?? null,
        quantity: line.quantity ?? null,
        unit: line.unit ?? null,
        rateMinor: present(line.rate)
          ? toMinor(line.rate, o.currency, { section: s, line: l, field: "rate" })
          : null,
        amountMinor: present(line.amount)
          ? toMinor(line.amount, o.currency, { section: s, line: l, field: "amount" })
          : null,
        formula: line.formula ?? null,
        discount: line.discount ?? null,
        taxCode: line.taxCode ?? null,
        catalogItemId: line.catalogItemId ?? null,
        costMinor: line.catalogItemId ? (o.costs?.get(line.catalogItemId) ?? null) : null,
        lineage: own(line.lineage),
      };
    }),
  }));
}

/** The header of a version from what was typed, keeping the tax context the quote already has. */
export function toHeader(content: QuoteContent, tax: TaxContext): QuoteHeader {
  return {
    issueDate: content.issueDate ?? null,
    validUntil: content.validUntil ?? null,
    rounding: content.rounding,
    tax: { ...tax },
    discount: content.discount ?? null,
    schedule: content.schedule,
    terms: content.terms,
    materials: content.materials,
    reference: content.reference ?? null,
    planReference: content.planReference ?? null,
    notes: content.notes ?? null,
  };
}

const lineKey = (section: number, line: number): string => `${String(section)}:${String(line)}`;

/** A stored version as the engine's input. Lines are named by where they are ("0:3"), which is also how errors point. */
export function toCalcInput(
  version: Pick<
    QuoteVersionRow,
    | "currency"
    | "lengthUnit"
    | "areaUnit"
    | "quantityPrecision"
    | "rounding"
    | "tax"
    | "discount"
    | "schedule"
  > & { sections: StoredSection[] },
): QuoteInput {
  const money = (minor: number | null): string | undefined =>
    minor === null ? undefined : moneyToFixed({ minor: BigInt(minor), currency: version.currency });
  const tax = version.tax as unknown as TaxContext;
  return {
    currency: version.currency,
    // Measurements are computed from exactly what is stored; formulas read them in the unit the quote is written in.
    lengthUnit: "mm",
    formulaLengthUnit: asLengthUnit(version.lengthUnit),
    areaUnit: asAreaUnit(version.areaUnit),
    quantityPrecision: version.quantityPrecision,
    // A draft may hold lines that are not complete yet: they count for nothing and are listed as such. A quote is
    // only issued once none is left, so for every other version this changes nothing.
    incomplete: "blank",
    rounding: { to: version.rounding },
    ...(version.discount ? { discount: version.discount } : {}),
    ...(tax.regime !== "none" ? { tax } : {}),
    schedule: version.schedule.map((m, i) => ({ id: String(i), percent: m.percent })),
    sections: version.sections.map((section, s) => ({
      id: String(s),
      serial: section.serial,
      title: section.title,
      ...(section.discount ? { discount: section.discount } : {}),
      lines: section.lines.map((line, l): LineInput => {
        const rate = money(line.rateMinor);
        const amount = money(line.amountMinor);
        return {
          id: lineKey(s, l),
          serial: line.serial,
          description: line.description,
          kind: line.kind,
          ...(line.widthMm !== null ? { width: line.widthMm } : {}),
          ...(line.heightMm !== null ? { height: line.heightMm } : {}),
          ...(line.depthMm !== null ? { depth: line.depthMm } : {}),
          ...(line.measure ? { measure: line.measure } : {}),
          ...(line.quantity !== null ? { quantity: line.quantity } : {}),
          ...(line.unit ? { unit: line.unit } : {}),
          ...(rate !== undefined ? { rate } : {}),
          ...(amount !== undefined ? { amount } : {}),
          ...(line.formula ? { formula: line.formula } : {}),
          ...(line.discount ? { discount: line.discount } : {}),
          ...(line.taxCode ? { taxCode: line.taxCode } : {}),
        };
      }),
    })),
  };
}

export interface Computed {
  result: QuoteResult;
  warnings: QuoteWarning[];
}

export interface WarningSettings {
  /** Extra words that name work a term may exclude, on top of the defaults (the workspace's catalogue tags). */
  keywords?: readonly string[];
  /** Margin limits in percent; given only for a caller who may see costs. */
  lineMarginPercent?: string;
  quoteMarginPercent?: string;
}

/**
 * Works a stored version out. A line that cannot be worked out becomes a `QuoteContentError` that says which line.
 * A line's cost is its cost per unit times the quantity the engine found, or the cost itself for a lump sum.
 */
export function compute(
  version: Parameters<typeof toCalcInput>[0] & Pick<QuoteVersionRow, "terms" | "reference" | "planReference">,
  settings: WarningSettings = {},
): Computed {
  const input = toCalcInput(version);
  let result: QuoteResult;
  try {
    result = computeQuote(input);
  } catch (err) {
    if (!(err instanceof CalcError)) throw err;
    const [section, line] = err.lineId.split(":").map((n) => Number(n));
    const at = err.lineId.includes(":")
      ? { section: section ?? 0, line: line ?? 0 }
      : /^\d+$/.test(err.lineId)
        ? { section: Number(err.lineId) }
        : {};
    throw new QuoteContentError(err.code, at, err.message);
  }
  const costs: Record<string, string> = {};
  const wantsMargin = settings.lineMarginPercent !== undefined || settings.quoteMarginPercent !== undefined;
  if (wantsMargin) {
    version.sections.forEach((section, s) => {
      section.lines.forEach((line, l) => {
        if (line.costMinor === null) return;
        const quantity = result.sections[s]?.lines[l]?.quantity;
        const perUnit = dec(moneyToFixed({ minor: BigInt(line.costMinor), currency: version.currency }));
        const cost = line.kind === "lump_sum" || !quantity ? perUnit : perUnit.mul(dec(quantity));
        costs[lineKey(s, l)] = cost.toFixed(currencyExponent(version.currency));
      });
    });
  }
  const warnings = quoteWarnings(input, result, {
    terms: version.terms.flatMap((group) => group.items),
    conflictKeywords: [...new Set([...DEFAULT_CONFLICT_KEYWORDS, ...(settings.keywords ?? [])])],
    quoteReference: version.reference,
    planReference: version.planReference,
    ...(wantsMargin ? { costs } : {}),
    ...(settings.lineMarginPercent !== undefined ? { lineMarginPercent: settings.lineMarginPercent } : {}),
    ...(settings.quoteMarginPercent !== undefined ? { quoteMarginPercent: settings.quoteMarginPercent } : {}),
  });
  return { result, warnings };
}

const minor = (m: Money): number => Number(m.minor);

/** A measurement as it is shown and typed: in the quote's unit, without trailing zeros. */
export const shownLength = (mm: string | null, unit: LengthUnit): string | null =>
  mm === null ? null : fromMicrometres(millimetresToMicrometres(mm), unit, 3);

/** Where a warning points: the section and line counted from zero, when it is about a line. */
const position = (lineId: string | null): { section: number; line: number } | null => {
  if (!lineId?.includes(":")) return null;
  const [section, line] = lineId.split(":").map((n) => Number(n));
  return { section: section ?? 0, line: line ?? 0 };
};

/** Everything the screens and the PDF need about a version: what was typed, and every figure worked out. */
export function toView(version: QuoteVersionRow, computed: Computed) {
  const { result, warnings } = computed;
  const unit = asLengthUnit(version.lengthUnit);
  const money = (value: number | null): string | null =>
    value === null ? null : moneyToFixed({ minor: BigInt(value), currency: version.currency });
  return {
    versionId: version.id,
    versionNo: version.versionNo,
    status: version.status,
    currency: version.currency,
    lengthUnit: version.lengthUnit,
    areaUnit: version.areaUnit,
    issueDate: version.issueDate,
    validUntil: version.validUntil,
    reference: version.reference,
    planReference: version.planReference,
    notes: version.notes,
    rounding: version.rounding,
    quantityPrecision: version.quantityPrecision,
    /** The tax context the figures were worked out with, so that the editor can work a preview out the same way. */
    taxContext: version.tax,
    discount: version.discount,
    placeOfSupply: typeof version.tax.placeOfSupply === "string" ? version.tax.placeOfSupply : null,
    schedule: version.schedule.map((m, i) => ({
      label: m.label,
      percent: m.percent,
      amountMinor: minor(result.schedule[i]?.amount ?? { minor: 0n, currency: version.currency }),
    })),
    terms: version.terms,
    materials: version.materials,
    sections: version.sections.map((section, s) => {
      const computedSection = result.sections[s];
      return {
        id: section.id,
        /** Stays the same when the quote is saved again and in later versions; sent back when saving. */
        lineage: section.lineage,
        serial: section.serial,
        title: section.title,
        discount: section.discount,
        discountMinor: minor(computedSection?.discount ?? { minor: 0n, currency: version.currency }),
        subtotalMinor: minor(computedSection?.subtotal ?? { minor: 0n, currency: version.currency }),
        lines: section.lines.map((line, l) => {
          const c = computedSection?.lines[l];
          return {
            id: line.id,
            lineage: line.lineage,
            serial: line.serial,
            description: line.description,
            kind: line.kind,
            width: shownLength(line.widthMm, unit),
            height: shownLength(line.heightMm, unit),
            depth: shownLength(line.depthMm, unit),
            measure: line.measure,
            /** The quantity as typed (a count, or one stated in place of the measured one). */
            statedQuantity: line.quantity,
            unit: line.unit,
            rate: money(line.rateMinor),
            lumpSum: money(line.amountMinor),
            formula: line.formula,
            discount: line.discount,
            taxCode: line.taxCode,
            catalogItemId: line.catalogItemId,
            // Worked out:
            measuredQuantity: c?.measuredQuantity ?? null,
            quantity: c?.quantity ?? null,
            grossMinor: c ? minor(c.gross) : 0,
            discountMinor: c ? minor(c.discount) : 0,
            amountMinor: c ? minor(c.amount) : 0,
            taxRate: c?.taxRate ?? null,
            /** What the line still lacks before it can be worked out; its amounts are zero until then. */
            missing: c?.missing ?? null,
          };
        }),
      };
    }),
    totals: {
      grossMinor: minor(result.gross),
      discountMinor: minor(result.discount),
      discountPercent: result.discountPercent,
      totalMinor: minor(result.total),
      roundedMinor: minor(result.rounded),
      roundingDifferenceMinor: minor(result.roundingDifference),
      payableMinor: minor(result.payable),
      payableRoundedMinor: minor(result.payableRounded),
      payableRoundingDifferenceMinor: minor(result.payableRoundingDifference),
    },
    tax: result.tax
      ? {
          regime: result.tax.regime,
          beta: result.tax.beta,
          pricesIncludeTax: result.tax.pricesIncludeTax,
          taxableMinor: minor(result.tax.taxable),
          taxMinor: minor(result.tax.tax),
          groups: result.tax.groups.map((g) => ({
            rate: g.rate,
            taxableMinor: minor(g.taxable),
            taxMinor: minor(g.tax),
            components: g.components.map((c) => ({
              name: c.name,
              rate: c.rate,
              amountMinor: minor(c.amount),
            })),
          })),
        }
      : null,
    warnings: warnings.map((w) => {
      const lineId = "lineId" in w ? w.lineId : null;
      return { ...w, lineId: undefined, at: position(lineId) };
    }),
  };
}

export type QuoteVersionView = ReturnType<typeof toView>;

/** True when every line of the version can be worked out: only then can it be sent for approval or issued. */
export const isComplete = (computed: Computed): boolean =>
  computed.result.sections.every((section) => section.lines.every((line) => line.missing === null));

/** "950.00" as a person would type it: "950". Decimals that say something stay. */
const plainAmount = (minor: number | null, currency: string): string | null =>
  minor === null ? null : moneyToFixed({ minor: BigInt(minor), currency }).replace(/\.0+$/, "");

/**
 * The shape of a version as a template (Phase 2 S6b): its rooms and items with their rates, without the measurements
 * and areas of that one home; the payment schedule, the terms and the materials. A count stays, and so does the
 * number printed next to a lump sum; discounts, dates and references belong to the quote and are left behind.
 */
export function templateFromVersion(
  version: Pick<QuoteVersionRow, "currency" | "schedule" | "terms" | "materials" | "sections">,
): QuoteTemplateContent {
  return {
    sections: version.sections.map((section) => ({
      title: section.title,
      ...(section.serial === null ? {} : { serial: section.serial }),
      lines: section.lines.map((line) => {
        const rate = plainAmount(line.rateMinor, version.currency);
        const amount = plainAmount(line.amountMinor, version.currency);
        return {
          description: line.description,
          kind: line.kind,
          ...(line.serial === null ? {} : { serial: line.serial }),
          ...(line.measure ? { measure: line.measure } : {}),
          ...(line.kind !== "measured" && line.kind !== "running_length" && line.quantity !== null
            ? { quantity: line.quantity }
            : {}),
          ...(line.unit ? { unit: line.unit as NonNullable<QuoteLineContent["unit"]> } : {}),
          ...(rate !== null ? { rate } : {}),
          ...(amount !== null ? { amount } : {}),
          ...(line.formula ? { formula: line.formula } : {}),
          ...(line.taxCode ? { taxCode: line.taxCode } : {}),
          ...(line.catalogItemId ? { catalogItemId: line.catalogItemId } : {}),
        };
      }),
    })),
    schedule: version.schedule,
    terms: version.terms,
    materials: version.materials,
  };
}

/**
 * A template as the parts of a quote's content, on a given day. A line that was picked from the catalogue takes what
 * the item sells for that day (`rates`, minor units by item); without a rate that day it keeps the template's own.
 * A line whose catalogue item is gone (`known`) stays as words and figures and forgets where it came from.
 */
export function contentFromTemplate(
  template: QuoteTemplateContent,
  o: { currency: string; rates: ReadonlyMap<string, number>; known: ReadonlySet<string> },
): Pick<QuoteContent, "sections" | "schedule" | "terms" | "materials"> {
  return {
    sections: template.sections.map((section) => ({
      title: section.title,
      ...(section.serial == null ? {} : { serial: section.serial }),
      lines: section.lines.map((line) => {
        const itemId = line.catalogItemId && o.known.has(line.catalogItemId) ? line.catalogItemId : null;
        const todays = itemId ? plainAmount(o.rates.get(itemId) ?? null, o.currency) : null;
        return {
          ...line,
          catalogItemId: itemId,
          ...(todays === null ? {} : line.kind === "lump_sum" ? { amount: todays } : { rate: todays }),
        };
      }),
    })),
    schedule: template.schedule,
    terms: template.terms,
    materials: template.materials,
  };
}

/** A design as the first estimate reads it: its rooms and what goes into them, lengths in millimetres as text. */
export interface DesignForEstimate {
  rooms: {
    name: string;
    items: {
      catalogItemId: string | null;
      description: string;
      widthMm: string | null;
      heightMm: string | null;
      depthMm: string | null;
      quantity: string;
    }[];
  }[];
}

/** What the estimate needs to know of a catalogue item: how it is priced. */
export interface CatalogueForEstimate {
  pricing: "area" | "running_length" | "unit" | "lump_sum" | "formula";
  unit: string;
  measure: string | null;
  formula: string | null;
  taxCode: string | null;
}

const KIND_OF_PRICING = {
  area: "measured",
  running_length: "running_length",
  unit: "count",
  lump_sum: "lump_sum",
  formula: "formula",
} as const;
/** A line that is priced by its size or as one sum is written once for each piece, up to this many. */
const ESTIMATE_REPEAT_MAX = 20;

/**
 * The first estimate of a design (PRD M8 "build from floor plan + design selections"; Phase 3 S7) as the
 * sections of a quote: a section for every room that has something in it, a line for everything that goes in.
 * A line picked from the catalogue is priced the way its item is priced, at what the item sells for that day
 * (`rates`, minor units by item), with the design's measurements in the quote's unit of length. A line the
 * designer typed, or one whose item is gone or has no rate that day, comes without a price: a draft keeps it,
 * lists it as not complete, and does not go out until a person has priced it. Nothing is worked out here: the
 * figures are the quote engine's when the content is stored.
 */
export function contentFromDesign(
  design: DesignForEstimate,
  o: {
    currency: string;
    lengthUnit: LengthUnit;
    rates: ReadonlyMap<string, number>;
    items: ReadonlyMap<string, CatalogueForEstimate>;
    limits: { sections: number; linesPerSection: number };
  },
): QuoteContent["sections"] {
  const length = (mm: string | null): string | null =>
    mm === null ? null : fromMicrometres(millimetresToMicrometres(mm), o.lengthUnit, 3);
  const sections: QuoteContent["sections"] = [];
  for (const room of design.rooms) {
    const lines: QuoteLineContent[] = [];
    for (const item of room.items) {
      const from = item.catalogItemId ? o.items.get(item.catalogItemId) : undefined;
      if (!item.catalogItemId || !from) {
        // Typed by the designer: a count of something, for a person to price.
        lines.push({ description: item.description, kind: "count", quantity: item.quantity, unit: "no" });
        continue;
      }
      const kind = KIND_OF_PRICING[from.pricing];
      const todays = plainAmount(o.rates.get(item.catalogItemId) ?? null, o.currency);
      const sized = kind === "measured" || kind === "formula";
      const whole = /^\d+(\.0+)?$/.test(item.quantity) ? Number(item.quantity) : 0;
      const counted = kind === "count" || kind === "formula";
      // What is priced by its size, or as one sum, is written once for each piece.
      const pieces = counted ? 1 : whole >= 1 && whole <= ESTIMATE_REPEAT_MAX ? whole : 1;
      const line: QuoteLineContent = {
        description:
          counted || pieces > 1 || whole === 1
            ? item.description
            : `${item.description} (x ${item.quantity})`,
        kind,
        ...(sized || kind === "running_length" ? { width: length(item.widthMm) } : {}),
        ...(sized ? { height: length(item.heightMm), depth: length(item.depthMm) } : {}),
        ...(kind === "measured" && from.measure
          ? { measure: from.measure as NonNullable<QuoteLineContent["measure"]> }
          : {}),
        ...(counted ? { quantity: item.quantity } : {}),
        ...(kind === "lump_sum" ? {} : { unit: from.unit as NonNullable<QuoteLineContent["unit"]> }),
        ...(todays === null ? {} : kind === "lump_sum" ? { amount: todays } : { rate: todays }),
        ...(kind === "formula" && from.formula ? { formula: from.formula } : {}),
        ...(from.taxCode ? { taxCode: from.taxCode } : {}),
        catalogItemId: item.catalogItemId,
      };
      for (let piece = 0; piece < pieces; piece += 1) lines.push({ ...line });
    }
    if (lines.length > 0)
      sections.push({ title: room.name, lines: lines.slice(0, o.limits.linesPerSection) });
  }
  return sections.slice(0, o.limits.sections);
}
