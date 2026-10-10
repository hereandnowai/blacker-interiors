import { money, type InvoiceAmounts, type Money } from "@designos/calc";
import type { ContractValue } from "@designos/config";

/**
 * Between the engine's amounts (exact, with their currency) and the way the database and the screens carry them
 * (whole minor units). Pure: nothing is worked out here, only written the other way.
 */
const minor = (m: Money): number => {
  if (m.minor > BigInt(Number.MAX_SAFE_INTEGER) || m.minor < -BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("The amount is too large to be kept");
  return Number(m.minor);
};

/** The engine's amounts as they are kept. */
export function storedAmounts(amounts: InvoiceAmounts): ContractValue {
  return {
    groups: amounts.groups.map((group) => ({
      rate: group.rate,
      taxableMinor: minor(group.taxable),
      components: group.components.map((c) => ({ name: c.name, rate: c.rate, amountMinor: minor(c.amount) })),
    })),
    taxableMinor: minor(amounts.taxable),
    taxMinor: minor(amounts.tax),
    roundingMinor: minor(amounts.rounding),
    totalMinor: minor(amounts.total),
  };
}

/** Kept amounts as the engine takes them, to share them out or to add them up. */
export function toAmounts(value: ContractValue, currency: string): InvoiceAmounts {
  const of = (amountMinor: number): Money => money(BigInt(amountMinor), currency);
  return {
    currency,
    groups: value.groups.map((group) => ({
      rate: group.rate,
      taxable: of(group.taxableMinor),
      components: group.components.map((c) => ({ name: c.name, rate: c.rate, amount: of(c.amountMinor) })),
    })),
    taxable: of(value.taxableMinor),
    tax: of(value.taxMinor),
    rounding: of(value.roundingMinor),
    total: of(value.totalMinor),
  };
}
