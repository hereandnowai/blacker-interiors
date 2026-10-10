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

/**
 * A length as it is written on a plan or typed by a person: feet and inches (10'0", 9'4.5", 4', 6"), or a
 * number with mm, cm or m. Gives whole micrometres, or null when the text is not a length. A bare number is not
 * a length: it does not say its unit.
 */
export function parseLength(text: string): number | null {
  const t = text.trim();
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
    const per = { mm: UM_PER_MM, cm: UM_PER_CM, m: UM_PER_M }[
      (metric[2] ?? "").toLowerCase() as "mm" | "cm" | "m"
    ];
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
