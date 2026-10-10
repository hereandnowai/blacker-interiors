/**
 * A workspace's colours reach a document's style sheet, so only a plain six-digit hex colour is ever let through;
 * anything else becomes the fallback. Text on a coloured band is black or white, whichever reads better on it.
 */
const HEX = /^#[0-9a-f]{6}$/i;

export const safeColour = (value: unknown, fallback: string): string =>
  typeof value === "string" && HEX.test(value) ? value.toLowerCase() : fallback;

/** Relative luminance of a `#rrggbb` colour (WCAG 2), from 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const channel = (at: number): number => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Black or white, whichever has the higher contrast against the colour. */
export const textOn = (hex: string): "#111111" | "#ffffff" =>
  luminance(hex) > 0.179 ? "#111111" : "#ffffff";
