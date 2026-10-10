/**
 * The languages of the product and how `Intl` is told about them. Kept apart from the message catalogues so that
 * code that only formats (money in the browser) does not carry every translation with it.
 */
export const LOCALES = ["en", "ta", "ar", "hi"] as const;
export type Locale = (typeof LOCALES)[number];

/** BCP 47 tags for Intl formatting. The territory follows the launch markets (India, UAE). */
export const INTL_TAG: Record<Locale, string> = { en: "en-IN", ta: "ta-IN", ar: "ar-AE", hi: "hi-IN" };
