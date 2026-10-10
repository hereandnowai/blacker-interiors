import { INTL_TAG, type Locale } from "./locales.js";

/**
 * Money is stored as integer minor units plus an ISO 4217 code (CLAUDE.md). These helpers convert between that and what
 * people type and read. They only shift the decimal point as text; no amount ever passes through a float.
 */
export function minorDigits(currency: string): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

const DIGIT_SETS = ["٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹", "௦௧௨௩௪௫௬௭௮௯", "०१२३४५६७८९"];
const ASCII_DIGIT = new Map<string, string>();
for (const set of DIGIT_SETS) {
  let value = 0;
  for (const ch of set) {
    ASCII_DIGIT.set(ch, String(value));
    value += 1;
  }
}
const toAsciiDigits = (s: string): string => {
  let out = "";
  for (const ch of s) out += ASCII_DIGIT.get(ch) ?? ch;
  return out;
};

/**
 * Parses an amount as typed ("5,00,000", "1 250.50", "٥٠٠٠") into minor units. Returns null for anything that is not a
 * plain non-negative amount, has more decimals than the currency allows, or is too large to hold exactly.
 */
export function parseMoneyToMinor(input: string, currency: string): number | null {
  const digits = minorDigits(currency);
  const cleaned = toAsciiDigits(input.trim())
    .replace(/[\s,_٬']/g, "")
    .replace("٫", ".");
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return null;
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  if (fraction.length > digits) return null;
  const minor = BigInt(whole + fraction.padEnd(digits, "0"));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

/** Minor units as a plain decimal string for an input field: 150000000 INR -> "1500000", 1050 KWD -> "1.050". */
export function minorToInput(minor: number, currency: string): string {
  const digits = minorDigits(currency);
  // The sign is put back in front of the digits: "-5" paise is "-0.05", not "0-5".
  const text = String(Math.abs(Math.trunc(minor))).padStart(digits + 1, "0");
  const whole = `${minor < 0 ? "-" : ""}${text.slice(0, text.length - digits)}`;
  const fraction = digits > 0 ? text.slice(-digits) : "";
  return /^0*$/.test(fraction) ? whole : `${whole}.${fraction}`;
}

/** Localised currency text. Whole amounts drop the decimals ("₹15,00,000"); others keep the currency's decimals. */
export function formatMoney(minor: number, currency: string, locale: Locale): string {
  const digits = minorDigits(currency);
  const text = String(Math.abs(Math.trunc(minor))).padStart(digits + 1, "0");
  const whole = `${minor < 0 ? "-" : ""}${text.slice(0, text.length - digits)}`;
  const fraction = digits > 0 ? text.slice(-digits) : "";
  const isWhole = /^0*$/.test(fraction);
  const format = new Intl.NumberFormat(INTL_TAG[locale], {
    style: "currency",
    currency,
    minimumFractionDigits: isWhole ? 0 : digits,
    maximumFractionDigits: isWhole ? 0 : digits,
  });
  // A decimal string keeps every digit exact; Intl accepts it without converting to a float first.
  return format.format((isWhole ? whole : `${whole}.${fraction}`) as Intl.StringNumericLiteral);
}
