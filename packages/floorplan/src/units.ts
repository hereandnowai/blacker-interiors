/**
 * Lengths and areas of a floor plan. Every length is a whole number of micrometres (ADR-0005), so that sums and
 * areas are exact; feet, inches and metres exist only where something is typed in or shown.
 */
export const UM_PER_MM = 1_000;
export const UM_PER_CM = 10_000;
export const UM_PER_M = 1_000_000;
export const UM_PER_INCH = 25_400;
export const UM_PER_FOOT = 304_800;
export const UM2_PER_SQFT = 92_903_040_000n;
export const UM2_PER_SQM = 1_000_000_000_000n;

/** A number with up to three decimals, as thousandths: "4.5" is 4500. */
function thousandths(text: string): number {
  const [whole = "0", fraction = ""] = text.split(".");
  return Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
}

const FEET = /^(\d{1,4})\s*(?:'|’|′|ft|feet)\s*(?:(\d{1,2}(?:\.\d{1,3})?)\s*(?:"|”|″|''|in|inch|inches)?)?$/i;
const INCHES = /^(\d{1,4}(?:\.\d{1,3})?)\s*(?:"|”|″|''|in|inch|inches)$/i;
const METRIC = /^(\d{1,7}(?:\.\d{1,3})?)\s*(mm|cm|m)$/i;

/** The units a bare number can be read in: the workspace's own unit of length. */
export const LENGTH_UNITS = ["mm", "cm", "m", "in", "ft"] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];
const UM_PER: Record<LengthUnit, number> = {
  mm: UM_PER_MM,
  cm: UM_PER_CM,
  m: UM_PER_M,
  in: UM_PER_INCH,
  ft: UM_PER_FOOT,
};
const BARE = /^\d{1,7}(?:\.\d{1,3})?$/;

/**
 * A length as it is written on a plan or typed by a person: feet and inches (10'0", 9'4.5", 4', 6"), or a
 * number with mm, cm or m. Gives whole micrometres, or null when the text is not a length. A bare number does
 * not say its unit: it is read in `bareUnit` when one is given (10.5 with "ft" is ten and a half feet), and is
 * not a length otherwise.
 */
export function parseLength(text: string, bareUnit?: LengthUnit): number | null {
  const t = text.trim();
  if (bareUnit && BARE.test(t)) return Math.round((thousandths(t) * UM_PER[bareUnit]) / 1000);
  const feet = FEET.exec(t);
  if (feet) {
    const inches = feet[2] === undefined ? 0 : thousandths(feet[2]);
    if (inches >= 12_000) return null;
    return Number(feet[1]) * UM_PER_FOOT + Math.round((inches * UM_PER_INCH) / 1000);
  }
  const inches = INCHES.exec(t);
  if (inches) return Math.round((thousandths(inches[1] ?? "0") * UM_PER_INCH) / 1000);
  const metric = METRIC.exec(t);
  if (metric) {
    const per = UM_PER[(metric[2] ?? "").toLowerCase() as "mm" | "cm" | "m"];
    return Math.round((thousandths(metric[1] ?? "0") * per) / 1000);
  }
  return null;
}

/**
 * A room's size as a drawing states it: two lengths with "x" between them (10'0"x12'0", 3.2 m x 4 m). The first
 * is taken as the width and the second as the height, as written; null when it does not read as two lengths.
 */
export function parseStatedDimensions(text: string): { widthUm: number; heightUm: number } | null {
  const parts = text.trim().split(/\s*(?:x|X|×|by)\s*/);
  if (parts.length !== 2) return null;
  const widthUm = parseLength(parts[0] ?? "");
  const heightUm = parseLength(parts[1] ?? "");
  if (widthUm === null || heightUm === null || widthUm <= 0 || heightUm <= 0) return null;
  return { widthUm, heightUm };
}

/**
 * An area in square micrometres as square feet or square metres, with a fixed number of decimals, rounded half
 * up. Worked out in whole numbers, so that 120 sq.ft is "120.00" and never 119.99999.
 */
export function areaIn(areaUm2: bigint, unit: "sqft" | "sqm", decimals = 2): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) throw new RangeError("decimals is 0 to 6");
  if (areaUm2 < 0n) throw new RangeError("an area is not negative");
  const per = unit === "sqft" ? UM2_PER_SQFT : UM2_PER_SQM;
  const scale = 10n ** BigInt(decimals);
  const scaled = (areaUm2 * scale * 2n + per) / (per * 2n);
  const whole = scaled / scale;
  if (decimals === 0) return whole.toString();
  return `${whole.toString()}.${(scaled % scale).toString().padStart(decimals, "0")}`;
}

/** Whole micrometres as millimetres with three decimals, as text: how a length is kept in the database. */
export function mmText(um: number): string {
  if (!Number.isInteger(um) || um < 0) throw new RangeError("a length is a whole number of micrometres");
  return `${String(Math.floor(um / 1000))}.${String(um % 1000).padStart(3, "0")}`;
}

/** Square micrometres as square millimetres with six decimals, as text: how an area is kept in the database. */
export function mm2Text(um2: bigint): string {
  if (um2 < 0n) throw new RangeError("an area is not negative");
  return `${(um2 / 1_000_000n).toString()}.${(um2 % 1_000_000n).toString().padStart(6, "0")}`;
}

/** The other way: square millimetres with up to six decimals, as text, into square micrometres. */
export function um2OfMm2Text(text: string): bigint {
  const found = /^(\d{1,18})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!found) throw new RangeError("not an area in square millimetres");
  return BigInt(found[1] ?? "0") * 1_000_000n + BigInt((found[2] ?? "").padEnd(6, "0"));
}

/** A number with at most so many decimals, without zeros at its end: 3.2, 10, 0.125. */
function trimmed(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(/\.?0+$/, "");
}

/**
 * A length as a person reads and types it, in the workspace's own unit: feet and inches to a tenth of an inch
 * (10'6", 9'4.5"), metres to the millimetre (3.2 m), centimetres to a tenth (320 cm), whole millimetres
 * (3200 mm), inches to a tenth (126"). What it gives, `parseLength` reads again.
 */
export function lengthText(um: number, unit: LengthUnit): string {
  if (!Number.isFinite(um) || um < 0) throw new RangeError("a length is not negative");
  if (unit === "ft") {
    const tenths = Math.round(um / (UM_PER_INCH / 10));
    const feet = Math.floor(tenths / 120);
    return `${String(feet)}'${trimmed((tenths - feet * 120) / 10, 1)}"`;
  }
  if (unit === "in") return `${trimmed(Math.round(um / (UM_PER_INCH / 10)) / 10, 1)}"`;
  // Rounded as whole millimetres first: a half is then rounded up, as a person would.
  const mm = Math.round(um / UM_PER_MM);
  if (unit === "m") return `${trimmed(mm / 1000, 3)} m`;
  if (unit === "cm") return `${trimmed(mm / 10, 1)} cm`;
  return `${String(mm)} mm`;
}

/** The other way: millimetres with up to three decimals, as text, into whole micrometres. */
export function umOfMmText(text: string): number {
  const found = /^(\d{1,11})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!found) throw new RangeError("not a length in millimetres");
  return Number(found[1]) * 1000 + Number((found[2] ?? "").padEnd(3, "0"));
}
