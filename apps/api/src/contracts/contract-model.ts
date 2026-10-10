import { contractValue, type Money, type QuoteResult } from "@designos/calc";
import type { ContractSchedule, ContractValue } from "@designos/config";

/**
 * Between a worked-out quote and what a contract keeps of it (Phase 4 S2). Pure functions: no figure is computed
 * here. The value is the quote's own figures taken apart by `packages/calc`; this only writes them down in minor
 * units, the way the database and the screens carry money.
 */
const minor = (m: Money): number => {
  if (m.minor > BigInt(Number.MAX_SAFE_INTEGER) || m.minor < -BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("The amount is too large to be kept");
  return Number(m.minor);
};

/** What an accepted quote is worth as a contract: taxable amount per rate, each tax, the rounding, the total. */
export function valueFromQuote(result: QuoteResult): ContractValue {
  const value = contractValue(result);
  return {
    groups: value.groups.map((group) => ({
      rate: group.rate,
      taxableMinor: minor(group.taxable),
      components: group.components.map((c) => ({ name: c.name, rate: c.rate, amountMinor: minor(c.amount) })),
    })),
    taxableMinor: minor(value.taxable),
    taxMinor: minor(value.tax),
    roundingMinor: minor(value.rounding),
    totalMinor: minor(value.total),
  };
}

/** The quote's payment schedule with the amounts the engine gave each milestone. */
export function scheduleFromQuote(
  milestones: readonly { label: string; percent: string }[],
  result: QuoteResult,
): ContractSchedule {
  return milestones.map((m, i) => {
    const worked = result.schedule[i];
    if (!worked) throw new Error("The quote's schedule was not worked out");
    return { label: m.label, percent: m.percent, amountMinor: minor(worked.amount) };
  });
}
