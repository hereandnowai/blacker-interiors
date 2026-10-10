import { dec, Dec } from "./decimal.js";

/**
 * Lengths and areas (ADR-0004, CLAUDE.md). A length is a whole number of micrometres, which is exactly what the
 * database's millimetres with three decimals hold, and exact for feet and inches too (a foot is 304,800 µm, an inch
 * 25,400 µm). Areas are worked out from the lengths in the unit the quote is written in and rounded once, to the
 * workspace's area precision, so 26 ft by 2.75 ft is 71.5 sq.ft and never 71.49999.
 */
export type LengthUnit = "mm" | "cm" | "m" | "in" | "ft";
export type AreaUnit = "sqft" | "sqm";

/** Micrometres in one unit of length. */
export const MICROMETRES: Readonly<Record<LengthUnit, bigint>> = {
  mm: 1_000n,
  cm: 10_000n,
  m: 1_000_000n,
  in: 25_400n,
  ft: 304_800n,
};
/** The side of one unit of area. */
const SIDE: Readonly<Record<AreaUnit, LengthUnit>> = { sqft: "ft", sqm: "m" };
/** Ten kilometres: far beyond any room, and it keeps a slip of the keyboard out of the arithmetic. */
const MAX_MICROMETRES = 10_000_000_000n;

const notNegative = (um: bigint): bigint => {
  if (um < 0n) throw new Error("A length cannot be negative");
  return um;
};

/** A typed length ("2.75" in feet) as micrometres. Anything finer than a micrometre is rounded half up. */
export function toMicrometres(value: string | Dec, unit: LengthUnit): bigint {
  const length = typeof value === "string" ? dec(value) : value;
  if (length.isNegative()) throw new Error("A length cannot be negative");
  const um = length.mul(Dec.fromScaled(MICROMETRES[unit], 0)).toScaledInteger(0);
  if (um > MAX_MICROMETRES) throw new Error("The length is too large");
  return um;
}

/** Micrometres shown in a unit, rounded half up to `places` decimals, without trailing zeros. */
export function fromMicrometres(um: bigint, unit: LengthUnit, places: number): string {
  return Dec.fromScaled(notNegative(um), 0).div(Dec.fromScaled(MICROMETRES[unit], 0), places).toString();
}

/** The database's `numeric(14,3)` millimetres, as text, to micrometres. */
export const millimetresToMicrometres = (mm: string): bigint => toMicrometres(mm, "mm");

/** Micrometres as the text the database's `numeric(14,3)` millimetres take. */
export const micrometresToMillimetres = (um: bigint): string => Dec.fromScaled(notNegative(um), 3).toFixed(3);

/**
 * The product of lengths in one unit: one length is a running length, two an area, three a volume. Exact until the
 * single rounding at the end (half up, to `places` decimals, 2 unless told otherwise).
 */
export function product(lengthsUm: readonly bigint[], unit: LengthUnit, places = 2): Dec {
  if (lengthsUm.length === 0) throw new Error("At least one length is needed");
  if (!Number.isInteger(places) || places < 0)
    throw new Error("Decimal places must be a whole number, zero or more");
  let numerator = 1n;
  for (const um of lengthsUm) numerator *= notNegative(um);
  const denominator = MICROMETRES[unit] ** BigInt(lengthsUm.length);
  return Dec.fromScaled(numerator, 0).div(Dec.fromScaled(denominator, 0), places);
}

/** Width times height in square feet or square metres. */
export const area = (widthUm: bigint, heightUm: bigint, unit: AreaUnit, places = 2): Dec =>
  product([widthUm, heightUm], SIDE[unit], places);

/** A stated area in the other system: exact (a square foot is 0.09290304 sq.m), then rounded half up. */
export function convertArea(value: string | Dec, from: AreaUnit, to: AreaUnit, places = 2): Dec {
  const stated = typeof value === "string" ? dec(value) : value;
  const side = (unit: AreaUnit): Dec => Dec.fromScaled(MICROMETRES[SIDE[unit]], 0);
  // value x (from side)^2 / (to side)^2
  return stated
    .mul(side(from))
    .mul(side(from))
    .div(side(to).mul(side(to)), places);
}
