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
