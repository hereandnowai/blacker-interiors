import { dec } from "./decimal.js";
import { allocate, type Money } from "./money.js";

/**
 * Payment schedules (PRD M8: "payment schedule templates, for example 60/30/10, linked to milestones"). The
 * percentages must add up to 100; the amounts are shared by largest remainder so that they add up to the total to
 * the last minor unit.
 */
export interface MilestoneInput {
  id: string;
  /** Percent of the total, with up to four decimals ("60", "33.3333"). */
  percent: string;
}

export interface MilestoneResult {
  id: string;
  percent: string;
  amount: Money;
}

export function computeSchedule(total: Money, milestones: readonly MilestoneInput[]): MilestoneResult[] {
  if (milestones.length === 0) return [];
  const ids = new Set(milestones.map((m) => m.id));
  if (ids.size !== milestones.length) throw new Error("Two milestones have the same id");
  const percents = milestones.map((m) => {
    const value = dec(m.percent.trim());
    if (value.isNegative()) throw new Error("A milestone's percentage cannot be negative");
    return value;
  });
  const sum = percents.reduce((s, p) => s.add(p), dec("0"));
  if (!sum.eq(dec("100"))) throw new Error(`The milestones add up to ${sum.toString()}%, not 100%`);
  const shares = allocate(
    total,
    percents.map((p) => p.toScaledInteger(4)),
  );
  return milestones.map((m, i) => ({
    id: m.id,
    percent: (percents[i] ?? dec("0")).toString(),
    amount: shares[i] ?? { minor: 0n, currency: total.currency },
  }));
}
