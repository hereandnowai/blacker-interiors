import { dec, Dec, type Rounding } from "./decimal.js";

/**
 * Money as a whole number of minor units plus an ISO 4217 code (ADR-0004, CLAUDE.md: integer minor units, no
 * floats). The number of decimals comes from the currency: rupees and dirhams have two, yen none, Kuwaiti dinars
 * three.
 */
export interface Money {
  minor: bigint;
  currency: string;
}

/** Currencies that do not have two decimals (ISO 4217). Any other code is taken to have two. */
const EXPONENTS: Readonly<Record<string, number>> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
};
const CODE = /^[A-Z]{3}$/;

export function currencyExponent(currency: string): number {
  if (!CODE.test(currency)) throw new Error(`Not a currency code: "${currency}"`);
  return EXPONENTS[currency] ?? 2;
}

export function money(minor: bigint, currency: string): Money {
  currencyExponent(currency);
  return { minor, currency };
}

const same = (a: Money, b: Money): string => {
  if (a.currency !== b.currency) throw new Error(`Cannot combine ${a.currency} with ${b.currency}`);
  return a.currency;
};

/** An amount in major units ("57712.5") as money, rounded to the minor unit (half up unless told otherwise). */
export function moneyFromDecimal(value: Dec | string, currency: string, mode: Rounding = "half-up"): Money {
  const amount = typeof value === "string" ? dec(value) : value;
  return { minor: amount.toScaledInteger(currencyExponent(currency), mode), currency };
}

export const moneyToDecimal = (m: Money): Dec => Dec.fromScaled(m.minor, currencyExponent(m.currency));

/** Major units with all the currency's decimals: "57712.50", "1235" for yen. */
export const moneyToFixed = (m: Money): string => moneyToDecimal(m).toFixed(currencyExponent(m.currency));

export const addMoney = (a: Money, b: Money): Money => ({ minor: a.minor + b.minor, currency: same(a, b) });
export const subMoney = (a: Money, b: Money): Money => ({ minor: a.minor - b.minor, currency: same(a, b) });

/** The sum of amounts in one currency; an empty list is zero in that currency. */
export function sumMoney(amounts: readonly Money[], currency: string): Money {
  let total = money(0n, currency);
  for (const amount of amounts) total = addMoney(total, amount);
  return total;
}

export const compareMoney = (a: Money, b: Money): -1 | 0 | 1 => {
  same(a, b);
  return a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0;
};

/** The amount times a quantity, rate or fraction, rounded to the minor unit. */
export function mulMoney(m: Money, factor: Dec | string, mode: Rounding = "half-up"): Money {
  const by = typeof factor === "string" ? dec(factor) : factor;
  return { minor: Dec.fromScaled(m.minor, 0).mul(by).toScaledInteger(0, mode), currency: m.currency };
}

/**
 * Shares an amount by weights (a payment schedule's percentages, tax across lines) so that the parts add up to the
 * whole exactly: each part gets its share rounded down, and the units left over go one each to the parts with the
 * largest remainders, the earlier part first on a tie.
 */
export function allocate(total: Money, weights: readonly bigint[]): Money[] {
  const sum = weights.reduce((s, w) => s + w, 0n);
  if (weights.length === 0 || sum <= 0n || weights.some((w) => w < 0n))
    throw new Error("Weights must be zero or more and add up to more than zero");
  const negative = total.minor < 0n;
  const amount = negative ? -total.minor : total.minor;
  const parts = weights.map((w) => (amount * w) / sum);
  const remainders = weights.map((w, i) => ({ i, r: (amount * w) % sum }));
  let left = amount - parts.reduce((s, p) => s + p, 0n);
  remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of remainders) {
    if (left === 0n) break;
    parts[i] = (parts[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return parts.map((p) => ({ minor: negative ? -p : p, currency: total.currency }));
}

export interface TotalRounding {
  /** `none`: keep the minor units. `unit`: to the whole rupee, dirham... `minorStep`: to a multiple of minor units. */
  to: "none" | "unit" | { minorStep: bigint };
  mode?: Rounding;
}

/** A document total rounded by the workspace's rule, with what the rounding added or took away. */
export function roundMoney(m: Money, policy: TotalRounding): { rounded: Money; difference: Money } {
  const step =
    policy.to === "none"
      ? 1n
      : policy.to === "unit"
        ? 10n ** BigInt(currencyExponent(m.currency))
        : policy.to.minorStep;
  if (step <= 0n) throw new Error("The rounding step must be more than zero");
  const rounded =
    Dec.fromScaled(m.minor, 0)
      .div(Dec.fromScaled(step, 0), 0, policy.mode ?? "half-up")
      .toScaledInteger(0) * step;
  return {
    rounded: { minor: rounded, currency: m.currency },
    difference: { minor: rounded - m.minor, currency: m.currency },
  };
}
