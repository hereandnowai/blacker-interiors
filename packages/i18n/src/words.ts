import { toCardinal as arabicCardinal } from "n2words/ar";
import { minorDigits } from "./money.js";

/**
 * An amount of money in words, as it is written at the foot of a quote (PRD 4.2: Indian with lakh and crore,
 * international with million and billion, Arabic). The English is our own, so that the wording is the same everywhere
 * and can be checked against the reference estimate; Arabic number words come from `n2words` (ADR-0004), and the
 * Arabic phrasing around them needs a native speaker's review before a real quote goes out (Q42).
 *
 * Imported as `@designos/i18n/words`, not from the package's main entry: the number tables are only needed where
 * documents are made (the API and the worker), and the main entry is also loaded by the browser.
 */
export type WordsSystem = "indian" | "international" | "arabic";

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const below100 = (n: number): string => {
  if (n < 20) return ONES[n] ?? "";
  const ones = n % 10;
  return `${TENS[Math.floor(n / 10)] ?? ""}${ones ? `-${ONES[ones] ?? ""}` : ""}`;
};
const below1000 = (n: number): string => {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) return below100(rest);
  return `${ONES[hundreds] ?? ""} hundred${rest ? ` and ${below100(rest)}` : ""}`;
};
/** The last group: "and five" after something larger, as in "one lakh and five". */
const tail = (n: number, after: boolean): string => (after && n < 100 ? `and ${below100(n)}` : below1000(n));

function indian(n: bigint): string {
  if (n < 1000n) return below1000(Number(n));
  const crore = n / 10_000_000n;
  const rest = Number(n % 10_000_000n);
  const lakh = Math.floor(rest / 100_000);
  const thousand = Math.floor((rest % 100_000) / 1000);
  const last = rest % 1000;
  const parts: string[] = [];
  if (crore > 0n) parts.push(`${indian(crore)} crore`);
  if (lakh > 0) parts.push(`${below100(lakh)} lakh`);
  if (thousand > 0) parts.push(`${below100(thousand)} thousand`);
  if (last > 0) parts.push(tail(last, parts.length > 0));
  return parts.join(" ");
}

const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion"];

function international(n: bigint): string {
  if (n < 1000n) return below1000(Number(n));
  const groups: number[] = [];
  for (let rest = n; rest > 0n; rest /= 1000n) groups.push(Number(rest % 1000n));
  if (groups.length > SCALES.length) throw new Error("The number is too large to write in words");
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i] ?? 0;
    if (group === 0) continue;
    parts.push(i === 0 ? tail(group, parts.length > 0) : `${below1000(group)} ${SCALES[i] ?? ""}`);
  }
  return parts.join(" ");
}

/** A whole number, zero or more, in words: lower case in English. */
export function numberInWords(n: bigint, system: WordsSystem): string {
  if (n < 0n) throw new Error("Only numbers from zero up can be written in words");
  if (system === "arabic") return arabicCardinal(n);
  return system === "indian" ? indian(n) : international(n);
}

interface EnglishUnit {
  one: string;
  many: string;
}
interface ArabicUnit {
  /** After 1 and after hundreds and thousands: درهم. */
  one: string;
  /** Exactly two: درهمان. */
  two: string;
  /** After 3 to 10: دراهم. */
  few: string;
  /** After 11 to 99: درهمًا. */
  many: string;
  feminine?: boolean;
}
interface CurrencyWords {
  en: { major: EnglishUnit; minor: EnglishUnit };
  ar: { major: ArabicUnit; minor: ArabicUnit };
}

const FILS: ArabicUnit = { one: "فلس", two: "فلسان", few: "فلوس", many: "فلسًا" };
const BAISA: ArabicUnit = { one: "بيسة", two: "بيستان", few: "بيسات", many: "بيسةً", feminine: true };
const CENT_AR: ArabicUnit = { one: "سنت", two: "سنتان", few: "سنتات", many: "سنتًا" };
const CENT_EN: EnglishUnit = { one: "cent", many: "cents" };
const FILS_EN: EnglishUnit = { one: "fils", many: "fils" };
const DINAR: ArabicUnit = { one: "دينار", two: "ديناران", few: "دنانير", many: "دينارًا" };

const CURRENCIES: Readonly<Record<string, CurrencyWords>> = {
  INR: {
    en: { major: { one: "rupee", many: "rupees" }, minor: { one: "paisa", many: "paise" } },
    ar: {
      major: { one: "روبية", two: "روبيتان", few: "روبيات", many: "روبيةً", feminine: true },
      minor: BAISA,
    },
  },
  AED: {
    en: { major: { one: "dirham", many: "dirhams" }, minor: FILS_EN },
    ar: { major: { one: "درهم", two: "درهمان", few: "دراهم", many: "درهمًا" }, minor: FILS },
  },
  SAR: {
    en: { major: { one: "riyal", many: "riyals" }, minor: { one: "halala", many: "halalas" } },
    ar: {
      major: { one: "ريال", two: "ريالان", few: "ريالات", many: "ريالًا" },
      minor: { one: "هللة", two: "هللتان", few: "هللات", many: "هللةً", feminine: true },
    },
  },
  KWD: { en: { major: { one: "dinar", many: "dinars" }, minor: FILS_EN }, ar: { major: DINAR, minor: FILS } },
  BHD: { en: { major: { one: "dinar", many: "dinars" }, minor: FILS_EN }, ar: { major: DINAR, minor: FILS } },
  OMR: {
    en: { major: { one: "rial", many: "rials" }, minor: { one: "baisa", many: "baisa" } },
    ar: { major: { one: "ريال", two: "ريالان", few: "ريالات", many: "ريالًا" }, minor: BAISA },
  },
  USD: {
    en: { major: { one: "dollar", many: "dollars" }, minor: CENT_EN },
    ar: { major: { one: "دولار", two: "دولاران", few: "دولارات", many: "دولارًا" }, minor: CENT_AR },
  },
  EUR: {
    en: { major: { one: "euro", many: "euros" }, minor: CENT_EN },
    ar: { major: { one: "يورو", two: "يورو", few: "يورو", many: "يورو" }, minor: CENT_AR },
  },
  GBP: {
    en: { major: { one: "pound", many: "pounds" }, minor: { one: "penny", many: "pence" } },
    ar: {
      major: { one: "جنيه", two: "جنيهان", few: "جنيهات", many: "جنيهًا" },
      minor: { one: "بنس", two: "بنسان", few: "بنسات", many: "بنسًا" },
    },
  },
  JPY: {
    en: { major: { one: "yen", many: "yen" }, minor: { one: "sen", many: "sen" } },
    ar: { major: { one: "ين", two: "ين", few: "ين", many: "ين" }, minor: CENT_AR },
  },
};

/** A currency without words of its own is named by its code, which is never wrong. */
const fallback = (code: string): CurrencyWords => ({
  en: { major: { one: code, many: code }, minor: { one: `${code} minor unit`, many: `${code} minor units` } },
  ar: {
    major: { one: code, two: code, few: code, many: code },
    minor: { one: `${code} (جزء)`, two: `${code} (جزء)`, few: `${code} (جزء)`, many: `${code} (جزء)` },
  },
});

/** A counted thing in Arabic: the noun's form follows the number's last two digits. */
function arabicCounted(n: bigint, unit: ArabicUnit): string {
  if (n === 1n) return `${unit.one} ${unit.feminine ? "واحدة" : "واحد"}`;
  if (n === 2n) return unit.two;
  const lastTwo = Number(n % 100n);
  const noun = lastTwo >= 3 && lastTwo <= 10 ? unit.few : lastTwo >= 11 ? unit.many : unit.one;
  return `${arabicCardinal(n)} ${noun}`;
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Money in words: `amountInWords(180336300n, "INR", "indian")` is "Eighteen lakh three thousand three hundred and
 * sixty-three rupees only". `minor` is the amount in the currency's minor units and may not be negative.
 */
export function amountInWords(minor: bigint, currency: string, system: WordsSystem): string {
  if (minor < 0n) throw new Error("Only amounts from zero up can be written in words");
  const scale = 10n ** BigInt(minorDigits(currency));
  const major = minor / scale;
  const rest = minor % scale;
  const words = CURRENCIES[currency] ?? fallback(currency);
  if (system === "arabic") {
    const parts: string[] = [];
    if (major > 0n || rest === 0n)
      parts.push(
        major === 0n ? `${arabicCardinal(0n)} ${words.ar.major.one}` : arabicCounted(major, words.ar.major),
      );
    if (rest > 0n) parts.push(arabicCounted(rest, words.ar.minor));
    return `${parts.join(" و")} فقط لا غير`;
  }
  const count = (n: bigint, unit: EnglishUnit): string =>
    `${numberInWords(n, system)} ${n === 1n ? unit.one : unit.many}`;
  const parts: string[] = [];
  if (major > 0n || rest === 0n) parts.push(count(major, words.en.major));
  if (rest > 0n) parts.push(count(rest, words.en.minor));
  return `${capitalise(parts.join(" and "))} only`;
}

/** The system a workspace's quotes use: Arabic text in Arabic, lakh and crore in India, million elsewhere. */
export const wordsSystemFor = (locale: string, region: string): WordsSystem =>
  locale === "ar" ? "arabic" : region.trim().toUpperCase() === "IN" ? "indian" : "international";
