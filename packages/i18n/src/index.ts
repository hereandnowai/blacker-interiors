import ar from "../messages/ar.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import hi from "../messages/hi.json" with { type: "json" };
import ta from "../messages/ta.json" with { type: "json" };

export const LOCALES = ["en", "ta", "ar", "hi"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** en, ta and ar are complete in Phase 0; hi is scaffolded and falls back to English key by key (Q12). */
export const COMPLETE_LOCALES = ["en", "ta", "ar"] as const satisfies readonly Locale[];

export type Messages = typeof en;
export interface MessageTree {
  [key: string]: string | MessageTree;
}

const RTL = new Set<Locale>(["ar"]);

export const isLocale = (value: unknown): value is Locale =>
  typeof value === "string" && (LOCALES as readonly string[]).includes(value);
export const directionOf = (locale: Locale): "ltr" | "rtl" => (RTL.has(locale) ? "rtl" : "ltr");

/** BCP 47 tags for Intl formatting. The territory follows the launch markets (India, UAE). */
export const INTL_TAG: Record<Locale, string> = { en: "en-IN", ta: "ta-IN", ar: "ar-AE", hi: "hi-IN" };

const catalogs: Record<Locale, MessageTree> = { en, ta, ar, hi };

function merge(base: MessageTree, over: MessageTree): MessageTree {
  const out: MessageTree = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] = typeof value === "object" && typeof current === "object" ? merge(current, value) : value;
  }
  return out;
}

/** Messages for a locale with English filling any missing key, so an incomplete translation never shows a raw key. */
export function loadMessages(locale: Locale): Messages {
  return (locale === "en" ? en : merge(en, catalogs[locale])) as Messages;
}

/** Parses an Accept-Language style or cookie value to a supported locale, else the fallback. */
export function resolveLocale(
  candidate: string | null | undefined,
  fallback: Locale = DEFAULT_LOCALE,
): Locale {
  if (!candidate) return fallback;
  const base = candidate.toLowerCase().split(/[-_;,]/)[0] ?? "";
  return isLocale(base) ? base : fallback;
}

/** All dotted key paths of a catalog (used by tests and tooling). */
export function flattenKeys(tree: MessageTree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : flattenKeys(v, `${prefix}${k}.`),
  );
}

export const rawCatalogs = catalogs;
export { formatMoney, minorDigits, minorToInput, parseMoneyToMinor } from "./money.js";
export { isTimeZone, utcToZonedInput, zonedToUtc } from "./datetime.js";
