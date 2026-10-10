import { ROOM_ASPECTS, type SuggestRoomWordsInput } from "@designos/config";

/** The prompt and its version for a room's words in the client's deck (`packages/ai/prompts`). */
export const ROOM_WORDS_PROMPT = "deck-wording.v1";

const LANGUAGES = { en: "English", ta: "Tamil", hi: "Hindi", ar: "Arabic" } as const;
const NOTHING = "(nothing given)";

/**
 * What the prompt for a room's words is filled with: plain words only, each on its own line of the prompt. Money
 * never goes in (the form does not send any, and prices are never AI's business).
 */
export function roomWordsInput(o: SuggestRoomWordsInput): Record<string, string> {
  const chosen = ROOM_ASPECTS.map((aspect) => [aspect, o.chosen[aspect] ?? ""] as const)
    .filter(([, words]) => words !== "")
    .map(([aspect, words]) => `${aspect}: ${words}`);
  // The same room described the same way is the same question, whatever order the lines were typed in.
  const items = [...new Set(o.items)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    language: LANGUAGES[o.locale],
    room: o.room,
    kind: o.roomType.replaceAll("_", " "),
    style: o.style ? o.style.replaceAll("_", " ") : NOTHING,
    chosen: chosen.length > 0 ? chosen.join("; ") : NOTHING,
    items: items.length > 0 ? items.join("; ") : NOTHING,
    notes: o.notes === "" ? NOTHING : o.notes,
  };
}

/** The words as they fit a room's notes: one paragraph, no quotation marks around it, at most 1,000 characters. */
export function roomWordsOf(result: unknown): string | null {
  const text = (result as { text?: unknown } | null)?.text;
  if (typeof text !== "string") return null;
  const tidy = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, "")
    .trim();
  return tidy === "" ? null : tidy.slice(0, 1000);
}
