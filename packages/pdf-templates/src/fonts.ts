import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

/**
 * The fonts of every document (ADR-0003): Noto Sans for Latin text and money signs, and its Tamil, Arabic and
 * Devanagari companions. They are read from the installed `@fontsource` packages and written into the page as data,
 * so a render needs no network and looks the same on every machine. A browser falls through the families in order
 * for each character, so one stack serves every language.
 */
const FILES: readonly (readonly [family: string, file: string])[] = [
  ["Noto Sans", "@fontsource/noto-sans/files/noto-sans-latin"],
  ["Noto Sans Ext", "@fontsource/noto-sans/files/noto-sans-latin-ext"], // the rupee sign lives here
  ["Noto Sans Tamil", "@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil"],
  ["Noto Sans Arabic", "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic"],
  ["Noto Sans Devanagari", "@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari"],
];

export const FONT_STACK = [...FILES.map(([family]) => `"${family}"`), "sans-serif"].join(", ");

let css: string | undefined;

/** The `@font-face` rules for the whole stack, regular and bold, with the font files inside. Read once. */
export function fontFaceCss(): string {
  if (css !== undefined) return css;
  const require = createRequire(import.meta.url);
  const rules: string[] = [];
  for (const [family, file] of FILES) {
    for (const weight of [400, 700] as const) {
      const data = readFileSync(require.resolve(`${file}-${String(weight)}-normal.woff2`)).toString("base64");
      rules.push(
        `@font-face{font-family:"${family}";font-style:normal;font-weight:${String(weight)};` +
          `src:url(data:font/woff2;base64,${data}) format("woff2")}`,
      );
    }
  }
  css = rules.join("\n");
  return css;
}
