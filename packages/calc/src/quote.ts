import { dec, type Dec } from "./decimal.js";
import { evaluateFormula, FormulaError } from "./formula.js";
import { product, toMicrometres, type AreaUnit, type LengthUnit } from "./measure.js";
import {
  addMoney,
  allocate,
  currencyExponent,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  roundMoney,
  subMoney,
  sumMoney,
  type Money,
  type TotalRounding,
} from "./money.js";
import { computeSchedule, type MilestoneInput, type MilestoneResult } from "./schedule.js";
import { computeTax, taxRateFor, type TaxContext, type TaxResult } from "./tax.js";

/**
 * A quote worked out from what was typed (PRD M8, ADR-0004). Everything a screen or a PDF shows about a quote's
 * figures comes from here: quantities, line amounts, section subtotals, the total and its rounding. Pure: the same
 * input always gives the same output, and nothing here reads a clock, a database or a network.
 */
export type LineKind = "measured" | "count" | "running_length" | "lump_sum" | "formula";

/** A reduction: a percentage of what it applies to ("5" is 5%), or an amount in major units. */
export type Discount = { kind: "percent"; value: string } | { kind: "amount"; value: string };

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
  /** A discount on this line alone. */
  discount?: Discount;
  /** The line's tax code (HSN or SAC in India, a VAT category elsewhere); the default rate applies without one. */
  taxCode?: string;
}

export interface SectionInput {
  id: string;
  serial?: number | null;
  title: string;
  lines: LineInput[];
  /** A discount on the section's lines together, after any discounts of their own. */
  discount?: Discount;
}

export interface QuoteInput {
  currency: string;
  /** The unit measurements are typed in. */
  lengthUnit: LengthUnit;
  /** The unit areas are shown and priced in. */
  areaUnit: AreaUnit;
  /**
   * The unit W, H and D stand for in a formula; `lengthUnit` unless given. A quote whose measurements are stored in
   * millimetres but written in feet sets this to feet, so that a formula means what its author wrote.
   */
  formulaLengthUnit?: LengthUnit;
  /** Decimals of a worked-out quantity; 2 unless the workspace says otherwise. */
  quantityPrecision?: number;
  sections: SectionInput[];
  /** A discount on the whole quote, after line and section discounts. All discounts come off before tax. */
  discount?: Discount;
  /** How the total is rounded; not at all unless the workspace says otherwise. */
  rounding?: TotalRounding;
  /** The tax to work out; none unless given. */
  tax?: TaxContext;
  /** Payment milestones as percentages of what is payable; they must add up to 100. */
  schedule?: MilestoneInput[];
  /**
   * What to do with a line that is not complete yet (no measurements, quantity, rate, amount or formula): refuse the
   * quote, which is the default, or carry the line at nothing and say what it lacks (`LineResult.missing`), as a
   * draft that is still being written does. Anything that is typed wrongly is refused either way.
   */
  incomplete?: "refuse" | "blank";
}

/** What a line still lacks before it can be worked out. */
export type MissingPart = "measurements" | "quantity" | "rate" | "amount" | "formula";

export interface LineResult {
  id: string;
  kind: LineKind;
  /** The quantity the measurements give, when the line has the measurements for it. */
  measuredQuantity: string | null;
  /** The quantity the amount was worked out from: the stated one if there is one, else the measured one. */
  quantity: string | null;
  rate: Money | null;
  /** Quantity times rate (or the lump sum, or the formula's result), before any discount. */
  gross: Money;
  /** The line's own discount. */
  discount: Money;
  /** What the line is quoted at: gross less its own discount. */
  amount: Money;
  /** The amount tax is worked out on: `amount` less the line's share of section and quote discounts. */
  taxable: Money;
  /** The line's tax rate in percent, when the quote has tax. */
  taxRate: string | null;
  /** What the line lacks, when the quote was worked out with `incomplete: "blank"`; its amounts are then zero. */
  missing: MissingPart | null;
}

export interface SectionResult {
  id: string;
  lines: LineResult[];
  /** The section's own discount. */
  discount: Money;
  /** What the section is quoted at: its lines' amounts less its own discount. */
  subtotal: Money;
}

export interface QuoteResult {
  currency: string;
  sections: SectionResult[];
  /** Every line before any discount. */
  gross: Money;
  /** All discounts together, and as a percentage of `gross` (two decimals) for approval limits. */
  discount: Money;
  discountPercent: string;
  /** The sections less the quote's own discount, as typed: before tax, or with it when prices include tax. */
  total: Money;
  /** `total` as it is quoted, and what the rounding added or took away. */
  rounded: Money;
  roundingDifference: Money;
  /** Null when the quote carries no tax. */
  tax: TaxResult | null;
  /** What the client pays: `total` plus tax when tax is added on top, else `total`. */
  payable: Money;
  payableRounded: Money;
  payableRoundingDifference: Money;
  /** The milestones' amounts, which add up to `payableRounded`. */
  schedule: MilestoneResult[];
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
  | "invalid_discount"
  | "discount_too_large"
  | "invalid_schedule"
  | "duplicate_id";

/**
 * Something that cannot be worked out. `lineId` says where: a line's id, a section's id for a section discount, or
 * "quote" for the quote's own discount. The API turns the code into a message for the screen.
 */
export class CalcError extends Error {
  constructor(
    readonly code: CalcErrorCode,
    readonly lineId: string,
    message: string,
  ) {
    super(message);
  }
}

const MISSING: Readonly<Partial<Record<CalcErrorCode, MissingPart>>> = {
  missing_measurements: "measurements",
  missing_quantity: "quantity",
  missing_rate: "rate",
  missing_amount: "amount",
  missing_formula: "formula",
};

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
  formulaLengthUnit: LengthUnit;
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

/** A discount's size on a base, or a CalcError naming where it was given. */
function discountOn(discount: Discount | undefined, base: Money, where: string, what: string): Money {
  if (!discount) return money(0n, base.currency);
  let value: Dec;
  try {
    value = dec(discount.value.trim());
  } catch {
    throw new CalcError("invalid_discount", where, `The discount on ${what} is not a number`);
  }
  if (value.isNegative())
    throw new CalcError("invalid_discount", where, `The discount on ${what} cannot be negative`);
  if (discount.kind === "percent") {
    if (value.cmp(dec("100")) > 0)
      throw new CalcError("invalid_discount", where, `The discount on ${what} cannot be more than 100%`);
    return moneyFromDecimal(moneyToDecimal(base).mul(value).div(dec("100"), 6), base.currency);
  }
  const amount = moneyFromDecimal(value, base.currency);
  if (amount.minor > base.minor)
    throw new CalcError("discount_too_large", where, `The discount on ${what} is more than its amount`);
  return amount;
}

/** A line before its discount and tax are known. */
type Priced = Pick<LineResult, "id" | "kind" | "measuredQuantity" | "quantity" | "rate"> & { amount: Money };

function priceLine(line: LineInput, c: Context): Priced {
  const stated = given(line.quantity) ? number(line, "quantity", line.quantity) : null;
  // A rate is money: it is rounded to the currency's minor unit first, so that the rate shown is the rate used.
  const rateMoney = given(line.rate) ? moneyFromDecimal(number(line, "rate", line.rate), c.currency) : null;
  const rate = rateMoney ? moneyToDecimal(rateMoney) : null;
  const priced = (quantity: Dec, measuredQuantity: Dec | null): Priced => {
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
      // A measurement in a formula is a plain number in the formula's unit, exact to six decimals.
      const value = (field: "width" | "height" | "depth"): Dec => {
        if (!given(line[field])) return dec("0");
        const typed = number(line, field, line[field] ?? "");
        if (c.formulaLengthUnit === c.lengthUnit) return typed;
        return product([toMicrometres(typed, c.lengthUnit)], c.formulaLengthUnit, 6);
      };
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

/** The payment schedule, or a CalcError on the quote when its percentages cannot be shared by. */
function schedule(total: Money, milestones: readonly MilestoneInput[]): MilestoneResult[] {
  try {
    return computeSchedule(total, milestones);
  } catch (err) {
    throw new CalcError("invalid_schedule", "quote", (err as Error).message);
  }
}

/** Shares a discount over amounts in proportion to them; with nothing to share over, everyone gets zero. */
function share(discount: Money, over: readonly Money[]): Money[] {
  if (discount.minor === 0n || over.every((m) => m.minor === 0n))
    return over.map((m) => money(0n, m.currency));
  return allocate(
    discount,
    over.map((m) => m.minor),
  );
}

/**
 * Works a quote out: every line, the discounts, every section's subtotal, the total and its rounding, the tax, what
 * is payable and the payment schedule.
 */
export function computeQuote(input: QuoteInput): QuoteResult {
  const places = input.quantityPrecision ?? 2;
  if (!Number.isInteger(places) || places < 0 || places > 6)
    throw new Error("The quantity precision must be a whole number from 0 to 6");
  const currency = money(0n, input.currency).currency;
  const c: Context = {
    currency,
    lengthUnit: input.lengthUnit,
    formulaLengthUnit: input.formulaLengthUnit ?? input.lengthUnit,
    areaUnit: input.areaUnit,
    places,
  };
  const rounding = input.rounding ?? { to: "none" };
  const seen = new Set<string>();

  // 1. Lines, each less its own discount; then each section less its discount.
  const drafts = input.sections.map((section) => {
    const lines = section.lines.map((line) => {
      if (seen.has(line.id))
        throw new CalcError("duplicate_id", line.id, `Two lines have the id "${line.id}"`);
      seen.add(line.id);
      let priced: Priced;
      let missing: MissingPart | null = null;
      try {
        priced = priceLine(line, c);
      } catch (err) {
        const part = err instanceof CalcError ? MISSING[err.code] : undefined;
        if (input.incomplete !== "blank" || !part) throw err;
        // A draft: the line counts for nothing until it is complete, and its own discount waits with it.
        missing = part;
        priced = {
          id: line.id,
          kind: line.kind,
          measuredQuantity: null,
          quantity: null,
          rate: null,
          amount: money(0n, currency),
        };
      }
      const discount = missing
        ? money(0n, currency)
        : discountOn(line.discount, priced.amount, line.id, `"${line.description}"`);
      return {
        input: line,
        priced,
        missing,
        gross: priced.amount,
        discount,
        amount: subMoney(priced.amount, discount),
      };
    });
    const before = sumMoney(
      lines.map((l) => l.amount),
      currency,
    );
    const discount = discountOn(section.discount, before, section.id, `the section "${section.title}"`);
    const afterSection = share(
      discount,
      lines.map((l) => l.amount),
    ).map((part, i) => subMoney(lines[i]?.amount ?? money(0n, currency), part));
    return { id: section.id, lines, discount, subtotal: subMoney(before, discount), afterSection };
  });

  // 2. The quote's own discount, shared over every line so that tax is taken on what is really charged.
  const sectionsTotal = sumMoney(
    drafts.map((d) => d.subtotal),
    currency,
  );
  const quoteDiscount = discountOn(input.discount, sectionsTotal, "quote", "the quote");
  const flat = drafts.flatMap((d) => d.afterSection);
  const quoteShares = share(quoteDiscount, flat);
  let at = 0;
  const sections = drafts.map((draft): SectionResult => ({
    id: draft.id,
    discount: draft.discount,
    subtotal: draft.subtotal,
    lines: draft.lines.map((line, i): LineResult => {
      const taxable = subMoney(
        draft.afterSection[i] ?? line.amount,
        quoteShares[at++] ?? money(0n, currency),
      );
      return {
        ...line.priced,
        gross: line.gross,
        discount: line.discount,
        amount: line.amount,
        taxable,
        taxRate: input.tax && input.tax.regime !== "none" ? taxRateFor(input.tax, line.input.taxCode) : null,
        missing: line.missing,
      };
    }),
  }));

  // 3. Totals, rounding, tax, what is payable, and the schedule.
  const lines = sections.flatMap((s) => s.lines);
  const gross = sumMoney(
    lines.map((l) => l.gross),
    currency,
  );
  const total = subMoney(sectionsTotal, quoteDiscount);
  const discount = subMoney(gross, total);
  const discountPercent =
    gross.minor === 0n
      ? "0"
      : moneyToDecimal(discount).mul(dec("100")).div(moneyToDecimal(gross), 2).toString();
  const { rounded, difference: roundingDifference } = roundMoney(total, rounding);
  const tax = input.tax
    ? computeTax(
        input.tax,
        lines.map((l) => ({ amount: l.taxable, rate: l.taxRate ?? "0" })),
        currency,
      )
    : null;
  const payable = tax && !tax.pricesIncludeTax ? addMoney(total, tax.tax) : total;
  const { rounded: payableRounded, difference: payableRoundingDifference } = roundMoney(payable, rounding);
  return {
    currency,
    sections,
    gross,
    discount,
    discountPercent,
    total,
    rounded,
    roundingDifference,
    tax,
    payable,
    payableRounded,
    payableRoundingDifference,
    schedule: schedule(payableRounded, input.schedule ?? []),
  };
}
