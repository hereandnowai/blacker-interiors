import { dec } from "./decimal.js";
import { moneyFromDecimal, moneyToDecimal, type Money } from "./money.js";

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
