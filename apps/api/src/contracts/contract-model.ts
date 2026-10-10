import { contractValue, creditFor, sumAmounts, type Money, type QuoteResult } from "@designos/calc";
import type { ContractSchedule, ContractValue } from "@designos/config";
import { storedAmounts, toAmounts } from "../billing/amounts.js";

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
export const valueFromQuote = (result: QuoteResult): ContractValue => storedAmounts(contractValue(result));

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

/**
 * What a contract was worth when it was signed: its value now with every change order that was agreed since taken
 * off again, figure by figure, by the engine. The contract's own document shows this value; the change orders are
 * documents of their own.
 */
export function valueAsSigned(
  contract: { value: ContractValue; currency: string },
  agreed: readonly { amounts: ContractValue }[],
): ContractValue {
  if (agreed.length === 0) return contract.value;
  const signed = storedAmounts(
    sumAmounts(contract.currency, [
      toAmounts(contract.value, contract.currency),
      ...agreed.map((order) => creditFor(toAmounts(order.amounts, contract.currency))),
    ]),
  );
  // A rate that only a change order brought in is nothing in the contract as it was signed: it is left out.
  const groups = signed.groups.filter(
    (group) => group.taxableMinor !== 0 || group.components.some((c) => c.amountMinor !== 0),
  );
  return { ...signed, groups: groups.length > 0 ? groups : signed.groups.slice(0, 1) };
}
