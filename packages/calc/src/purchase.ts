import { dec } from "./decimal.js";
import { contractValue, type InvoiceAmounts } from "./invoice.js";
import { moneyFromDecimal, moneyToDecimal, type Money } from "./money.js";
import { computeQuote } from "./quote.js";
import type { TaxRegime } from "./tax.js";

/**
 * Buying (PRD M11, Phase 5). Pure functions with exact arithmetic, like the rest of the engine; no AI (CLAUDE.md).
 */
export class PurchaseError extends Error {
  constructor(
    readonly code: "invalid_quantity",
    message: string,
  ) {
    super(message);
  }
}

/** A quantity as text with up to three decimals, more than nothing. */
const quantity = (text: string, what: string) => {
  if (!/^\d{1,12}(\.\d{1,3})?$/.test(text.trim()))
    throw new PurchaseError("invalid_quantity", `${what} is a number with up to three decimals`);
  const value = dec(text.trim());
  if (value.isZero()) throw new PurchaseError("invalid_quantity", `${what} is more than nothing`);
  return value;
};

/**
 * What one unit of an item costs when a pack that holds `packSize` of that unit costs `price` (a sheet of 32 sq.ft
 * at 2,400.00 is 75.00 a sq.ft), rounded to the currency's minor unit. It is for comparing vendors who sell in
 * different packs; an order is always for whole packs at the pack's own price.
 */
export function unitPriceOfPack(price: Money, packSize: string): Money {
  const size = quantity(packSize, "A pack's size");
  // Six decimals in between, so that the one rounding is the last step.
  return moneyFromDecimal(moneyToDecimal(price).div(size, 6), price.currency);
}

/** One line of a purchase order: so many packs at the price of a pack. */
export interface PurchaseLine {
  id: string;
  /** How many packs, more than nothing, with up to three decimals ("12", "2.5"). */
  packs: string;
  /** The price of one pack before tax, in major units ("2400", "2400.50"). */
  price: string;
  /** The line's tax rate in percent, when it is not the default one. */
  taxRate?: string | null;
}

/** The tax a purchase carries. */
export interface PurchaseTax {
  regime: TaxRegime;
  /** The rate, in percent, of a line that names none. */
  defaultRate: string;
  /**
   * India: true when the vendor is in the buyer's own state (central and state tax), false when in another
   * (integrated tax). True unless said otherwise; it means nothing elsewhere.
   */
  sameState?: boolean;
  /** False when the vendor charges no tax (not registered for it). True unless said otherwise. */
  charged?: boolean;
}

export interface PurchaseOrderValue {
  /** What each line comes to before tax: its packs times the price of a pack. */
  lines: { id: string; amount: Money }[];
  /** The order taken apart the way a document shows it: taxable amount per rate, each tax, and the total. */
  amounts: InvoiceAmounts;
}

/**
 * What a purchase order comes to. Each line is its packs times the price of a pack; the tax is worked out exactly
 * as on a quote, so that a purchase and a sale never round differently. Nothing is rounded to a whole unit. A
 * line that is not a quantity or a price is refused with the engine's `CalcError`, which names the line.
 */
export function purchaseOrderValue(o: {
  currency: string;
  tax?: PurchaseTax;
  lines: readonly PurchaseLine[];
}): PurchaseOrderValue {
  // A rate of a line's own is given to the engine as a tax code of its own.
  const code = (rate: string): string => `rate:${rate}`;
  const rates: Record<string, string> = {};
  for (const line of o.lines) if (line.taxRate) rates[code(line.taxRate)] = line.taxRate;
  const result = computeQuote({
    currency: o.currency,
    // Counts only: nothing is measured, so the units are never read.
    lengthUnit: "mm",
    areaUnit: "sqm",
    // Packs may be ordered to the thousandth, as stock is kept.
    quantityPrecision: 3,
    ...(o.tax && o.tax.regime !== "none"
      ? {
          tax: {
            regime: o.tax.regime,
            pricesIncludeTax: false,
            defaultRate: o.tax.defaultRate,
            rates,
            // The engine only asks whether the two are the same.
            supplierState: "vendor",
            placeOfSupply: o.tax.sameState === false ? "buyer" : "vendor",
            ...(o.tax.charged === false ? { registered: false } : {}),
          },
        }
      : {}),
    sections: [
      {
        id: "order",
        title: "",
        lines: o.lines.map((line) => ({
          id: line.id,
          description: "",
          kind: "count" as const,
          quantity: line.packs,
          rate: line.price,
          ...(line.taxRate ? { taxCode: code(line.taxRate) } : {}),
        })),
      },
    ],
  });
  return {
    lines: (result.sections[0]?.lines ?? []).map((line) => ({ id: line.id, amount: line.amount })),
    amounts: contractValue(result),
  };
}

/**
 * How many of an item's own unit so many packs are: twelve sheets of 32 sq.ft are 384 sq.ft. Stock is kept in the
 * item's unit, to three decimals; the one rounding (half up) is the last step.
 */
export function packsToUnits(packs: string, packSize: string): string {
  const units = quantity(packs, "The number of packs").mul(quantity(packSize, "A pack's size")).round(3);
  return units.toFixed(3).replace(/\.?0+$/, "");
}

/** One line of an item's stock ledger, oldest first: what came in or went out, and at what price it came in. */
export interface CostMovement {
  /** Signed, in the item's own unit: more than nothing came in, less went out. */
  quantity: string;
  /** What one unit cost, for stock that came in at a known price (goods received). */
  unitCost?: Money | null;
}

export interface StockCost {
  /** What one unit was last bought at. */
  last: Money;
  /** The moving average cost of what is on hand now. */
  average: Money;
}

/**
 * What an item's stock costs, for information (P5-Q2): the price it was last bought at, and the moving average.
 * Stock that comes in at a known price moves the average (what was on hand at the old average, what came in at
 * its own price); stock that goes out leaves at the average and does not move it; stock that came in without a
 * price (counted, returned from a job) is taken at the average of the day. Null until something has come in at a
 * price. Money is rounded once, at the end.
 */
export function stockCost(movements: readonly CostMovement[], currency: string): StockCost | null {
  let onHand = dec("0");
  let average: ReturnType<typeof dec> | null = null;
  let last: Money | null = null;
  for (const m of movements) {
    if (!/^-?\d{1,12}(\.\d{1,3})?$/.test(m.quantity.trim()))
      throw new PurchaseError("invalid_quantity", "A movement is a number with up to three decimals");
    const moved = dec(m.quantity.trim());
    if (m.unitCost && !moved.isNegative() && !moved.isZero()) {
      if (m.unitCost.currency !== currency)
        throw new PurchaseError("invalid_quantity", "A cost is in the workspace's own currency");
      const cost = moneyToDecimal(m.unitCost);
      const before = onHand.isNegative() ? dec("0") : onHand;
      const total = before.add(moved);
      // What was there at the old average and what came in at its price, over all of it.
      average = average === null ? cost : before.mul(average).add(moved.mul(cost)).div(total, 8);
      last = m.unitCost;
    }
    onHand = onHand.add(moved);
  }
  if (average === null || last === null) return null;
  return { last, average: moneyFromDecimal(average, currency) };
}

/**
 * How many whole packs cover a quantity: 100 sq.ft from sheets of 32 take 4 sheets. A vendor sells whole packs,
 * so what is needed is rounded up to the next one.
 */
export function packsToCover(needed: string, packSize: string): string {
  const packs = quantity(needed, "The quantity needed").div(quantity(packSize, "A pack's size"), 9, "up");
  return packs.round(0, "up").toFixed(0);
}

/** What a vendor offered for one line of a request: the price of a pack, and what a pack holds. */
export interface OfferLine {
  id: string;
  /** How much of the item is needed, in the item's own unit. */
  needed: string;
  /** The price of one pack before tax, in major units. */
  price: string;
  /** How many of the item's own unit one pack holds. */
  packSize: string;
}

export interface OfferValue {
  /** Per line: the whole packs that cover what is needed, and what they come to. */
  lines: { id: string; packs: string; amount: Money }[];
  /** All the lines together, before tax. */
  total: Money;
}

/**
 * What a vendor's answer to a request for prices comes to, before tax: for each line the whole packs that cover
 * what is needed, at the price of a pack. Answers are compared by this total, so that a vendor with a lower
 * price for a larger pack is not taken for the cheaper one when more would have to be bought.
 */
export function offerValue(currency: string, lines: readonly OfferLine[]): OfferValue {
  const covered = lines.map((line) => ({ ...line, packs: packsToCover(line.needed, line.packSize) }));
  const worth = purchaseOrderValue({
    currency,
    lines: covered.map((line) => ({ id: line.id, packs: line.packs, price: line.price })),
  });
  return {
    lines: covered.map((line, i) => ({
      id: line.id,
      packs: line.packs,
      amount: worth.lines[i]?.amount ?? moneyFromDecimal("0", currency),
    })),
    total: worth.amounts.total,
  };
}
