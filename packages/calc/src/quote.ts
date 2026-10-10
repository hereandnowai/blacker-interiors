import { dec, type Dec } from "./decimal.js";
import { evaluateFormula, FormulaError } from "./formula.js";
import { product, toMicrometres, type AreaUnit, type LengthUnit } from "./measure.js";
import {
  currencyExponent,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  roundMoney,
  sumMoney,
  type Money,
  type TotalRounding,
} from "./money.js";

/**
 * A quote worked out from what was typed (PRD M8, ADR-0004). Everything a screen or a PDF shows about a quote's
 * figures comes from here: quantities, line amounts, section subtotals, the total and its rounding. Pure: the same
 * input always gives the same output, and nothing here reads a clock, a database or a network.
 */
export type LineKind = "measured" | "count" | "running_length" | "lump_sum" | "formula";

/** Which measurements of a measured line multiply into its quantity. */
export type Measure = "W*H" | "W*D" | "H*D" | "W*H*D";

export interface LineInput {
  id: string;
  /** The serial number printed against the line, when it has one of its own. */
  serial?: number | null;
  description: string;
  kind: LineKind;
  /** Measurements as typed, in the quote's unit of length. Depth is often there only for the record. */
  width?: string;
  height?: string;
  depth?: string;
  /** `measured` lines only; width times height unless told otherwise. */
  measure?: Measure;
  /**
   * `count`: how many. `measured` and `running_length`: a quantity stated by hand, which is then used instead of the
   * one worked out from the measurements (the warnings compare the two). `lump_sum`: for the record only.
   */
  quantity?: string;
  /** What the quantity is counted in, as a key the screens translate: `sqft`, `sqm`, `rft`, `m`, `no`... */
  unit?: string;
  /** The price of one unit, in major units of the quote's currency ("1350", "1350.50"). */
  rate?: string;
  /** `lump_sum`: the amount itself, in major units. */
  amount?: string;
  /** `formula`: the amount as an expression over W, H, D, qty and rate (see formula.ts). */
  formula?: string;
}

export interface SectionInput {
  id: string;
  serial?: number | null;
  title: string;
  lines: LineInput[];
}

export interface QuoteInput {
  currency: string;
  /** The unit measurements are typed in. */
  lengthUnit: LengthUnit;
  /** The unit areas are shown and priced in. */
  areaUnit: AreaUnit;
  /** Decimals of a worked-out quantity; 2 unless the workspace says otherwise. */
  quantityPrecision?: number;
  sections: SectionInput[];
  /** How the total is rounded; not at all unless the workspace says otherwise. */
  rounding?: TotalRounding;
}

export interface LineResult {
  id: string;
  kind: LineKind;
  /** The quantity the measurements give, when the line has the measurements for it. */
  measuredQuantity: string | null;
  /** The quantity the amount was worked out from: the stated one if there is one, else the measured one. */
  quantity: string | null;
  rate: Money | null;
  amount: Money;
}

export interface SectionResult {
  id: string;
  lines: LineResult[];
  subtotal: Money;
}

export interface QuoteResult {
  currency: string;
  sections: SectionResult[];
  /** The sum of the sections, before rounding. */
  total: Money;
  /** The total as it is quoted, and what the rounding added or took away. */
  rounded: Money;
  roundingDifference: Money;
}

export type CalcErrorCode =
  | "missing_measurements"
  | "missing_quantity"
  | "missing_rate"
  | "missing_amount"
  | "missing_formula"
  | "invalid_number"
  | "negative_number"
  | "invalid_formula"
  | "duplicate_id";

/** A line that cannot be worked out. `lineId` says which; the API turns the code into a message for the screen. */
export class CalcError extends Error {
  constructor(
    readonly code: CalcErrorCode,
    readonly lineId: string,
    message: string,
  ) {
    super(message);
  }
}

/** The unit a run of length is counted in next to an area unit: feet with square feet, metres with square metres. */
const RUN_UNIT: Readonly<Record<AreaUnit, LengthUnit>> = { sqft: "ft", sqm: "m" };
const MEASURES: Readonly<Record<Measure, readonly ("width" | "height" | "depth")[]>> = {
  "W*H": ["width", "height"],
  "W*D": ["width", "depth"],
  "H*D": ["height", "depth"],
  "W*H*D": ["width", "height", "depth"],
};

interface Context {
  currency: string;
  lengthUnit: LengthUnit;
  areaUnit: AreaUnit;
  places: number;
}

/** Typed text as an exact number that is zero or more, or a CalcError naming the line. */
function number(line: LineInput, field: string, text: string): Dec {
  let value: Dec;
  try {
    value = dec(text.trim());
  } catch {
    throw new CalcError("invalid_number", line.id, `The ${field} of "${line.description}" is not a number`);
  }
  if (value.isNegative())
    throw new CalcError(
      "negative_number",
      line.id,
      `The ${field} of "${line.description}" cannot be negative`,
    );
  return value;
}

const given = (text: string | undefined): text is string => text !== undefined && text.trim() !== "";

/** The quantity a measured line's measurements give, in the quote's area unit; null when they are not all there. */
function measured(line: LineInput, c: Context): Dec | null {
  const needed = MEASURES[line.measure ?? "W*H"];
  const lengths: bigint[] = [];
  for (const field of needed) {
    const text = line[field];
    if (!given(text)) return null;
    lengths.push(toMicrometres(number(line, field, text), c.lengthUnit));
  }
  return product(lengths, RUN_UNIT[c.areaUnit], c.places);
}

/** The length of a running-length line (its width) in feet or metres; null when it is not given. */
function run(line: LineInput, c: Context): Dec | null {
  if (!given(line.width)) return null;
  return product(
    [toMicrometres(number(line, "width", line.width), c.lengthUnit)],
    RUN_UNIT[c.areaUnit],
    c.places,
  );
}

function computeLine(line: LineInput, c: Context): LineResult {
  const stated = given(line.quantity) ? number(line, "quantity", line.quantity) : null;
  // A rate is money: it is rounded to the currency's minor unit first, so that the rate shown is the rate used.
  const rateMoney = given(line.rate) ? moneyFromDecimal(number(line, "rate", line.rate), c.currency) : null;
  const rate = rateMoney ? moneyToDecimal(rateMoney) : null;
  const priced = (quantity: Dec, measuredQuantity: Dec | null): LineResult => {
    if (!rate) throw new CalcError("missing_rate", line.id, `"${line.description}" has no rate`);
    return {
      id: line.id,
      kind: line.kind,
      measuredQuantity: measuredQuantity?.toString() ?? null,
      quantity: quantity.toString(),
      rate: rateMoney,
      amount: moneyFromDecimal(quantity.mul(rate), c.currency),
    };
  };

  switch (line.kind) {
    case "measured": {
      const fromMeasurements = measured(line, c);
      const quantity = stated ?? fromMeasurements;
      if (!quantity) {
        throw new CalcError(
          "missing_measurements",
          line.id,
          `"${line.description}" needs its measurements or a stated quantity`,
        );
      }
      return priced(quantity, fromMeasurements);
    }
    case "running_length": {
      const fromWidth = run(line, c);
      const quantity = stated ?? fromWidth;
      if (!quantity)
        throw new CalcError(
          "missing_measurements",
          line.id,
          `"${line.description}" needs a length or a quantity`,
        );
      return priced(quantity, fromWidth);
    }
    case "count": {
      if (!stated) throw new CalcError("missing_quantity", line.id, `"${line.description}" needs a quantity`);
      return priced(stated, null);
    }
    case "lump_sum": {
      if (!given(line.amount))
        throw new CalcError("missing_amount", line.id, `"${line.description}" needs an amount`);
      return {
        id: line.id,
        kind: line.kind,
        measuredQuantity: null,
        quantity: stated?.toString() ?? null,
        rate: rateMoney,
        amount: moneyFromDecimal(number(line, "amount", line.amount), c.currency),
      };
    }
    case "formula": {
      if (!given(line.formula))
        throw new CalcError("missing_formula", line.id, `"${line.description}" needs a formula`);
      const value = (field: "width" | "height" | "depth"): Dec =>
        given(line[field]) ? number(line, field, line[field] ?? "") : dec("0");
      let amount: Dec;
      try {
        amount = evaluateFormula(
          line.formula,
          {
            W: value("width"),
            H: value("height"),
            D: value("depth"),
            qty: stated ?? dec("0"),
            rate: rate ?? dec("0"),
          },
          currencyExponent(c.currency),
        );
      } catch (err) {
        if (!(err instanceof FormulaError)) throw err;
        throw new CalcError(
          "invalid_formula",
          line.id,
          `The formula of "${line.description}": ${err.message}`,
        );
      }
      if (amount.isNegative())
        throw new CalcError(
          "negative_number",
          line.id,
          `The formula of "${line.description}" gives less than zero`,
        );
      return {
        id: line.id,
        kind: line.kind,
        measuredQuantity: null,
        quantity: stated?.toString() ?? null,
        rate: rateMoney,
        amount: moneyFromDecimal(amount, c.currency),
      };
    }
  }
}

/** Works a quote out: every line, every section's subtotal, the total and its rounding. */
export function computeQuote(input: QuoteInput): QuoteResult {
  const places = input.quantityPrecision ?? 2;
  if (!Number.isInteger(places) || places < 0 || places > 6)
    throw new Error("The quantity precision must be a whole number from 0 to 6");
  const c: Context = {
    currency: money(0n, input.currency).currency,
    lengthUnit: input.lengthUnit,
    areaUnit: input.areaUnit,
    places,
  };
  const seen = new Set<string>();
  const sections = input.sections.map((section): SectionResult => {
    const lines = section.lines.map((line) => {
      if (seen.has(line.id))
        throw new CalcError("duplicate_id", line.id, `Two lines have the id "${line.id}"`);
      seen.add(line.id);
      return computeLine(line, c);
    });
    return {
      id: section.id,
      lines,
      subtotal: sumMoney(
        lines.map((l) => l.amount),
        c.currency,
      ),
    };
  });
  const total = sumMoney(
    sections.map((s) => s.subtotal),
    c.currency,
  );
  const { rounded, difference } = roundMoney(total, input.rounding ?? { to: "none" });
  return { currency: c.currency, sections, total, rounded, roundingDifference: difference };
}
