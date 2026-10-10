import { suggestRoomWordsSchema } from "@designos/config";
import { promptProblem, readPrompt } from "@designos/ai";
import { describe, expect, it } from "vitest";
import { ROOM_WORDS_PROMPT, roomWordsInput, roomWordsOf } from "../src/design/room-words.js";

describe("the words for a room", () => {
  it("fills the prompt with plain words, and with everything the prompt needs", () => {
    const input = roomWordsInput(
      suggestRoomWordsSchema.parse({
        room: " Master bedroom ",
        roomType: "master_bedroom",
        style: "indian_contemporary",
        chosen: { flooring: "oak laminate", lighting: "", walls: "one wall in teak panelling" },
        items: ["Wardrobe with sliding shutters", "Queen cot", "Wardrobe with sliding shutters"],
        notes: "",
        locale: "ta",
      }),
    );
    expect(input).toEqual({
      language: "Tamil",
      room: "Master bedroom",
      kind: "master bedroom",
      style: "indian contemporary",
      chosen: "flooring: oak laminate; walls: one wall in teak panelling",
      items: "Queen cot; Wardrobe with sliding shutters",
      notes: "(nothing given)",
    });
    expect(promptProblem(readPrompt(ROOM_WORDS_PROMPT), "text.generate", input)).toBeNull();
  });

  it("says so when nothing was chosen yet, and asks the same question whatever the order of the lines", () => {
    const bare = roomWordsInput(
      suggestRoomWordsSchema.parse({ room: "Study", roomType: "study", locale: "en" }),
    );
    expect(bare).toMatchObject({
      style: "(nothing given)",
      chosen: "(nothing given)",
      items: "(nothing given)",
    });
    const one = roomWordsInput(
      suggestRoomWordsSchema.parse({ room: "Study", roomType: "study", items: ["b", "a"], locale: "en" }),
    );
    const two = roomWordsInput(
      suggestRoomWordsSchema.parse({ room: "Study", roomType: "study", items: ["a", "b"], locale: "en" }),
    );
    expect(one).toEqual(two);
  });

  it("takes nothing about money, and no field it does not know", () => {
    const base = { room: "Study", roomType: "study", locale: "en" };
    expect(suggestRoomWordsSchema.safeParse({ ...base, price: "1,00,000" }).success).toBe(false);
    expect(suggestRoomWordsSchema.safeParse({ ...base, chosen: { budget: "premium" } }).success).toBe(false);
    expect(suggestRoomWordsSchema.safeParse({ ...base, locale: "fr" }).success).toBe(false);
    expect(suggestRoomWordsSchema.safeParse({ ...base, style: "baroque" }).success).toBe(false);
    expect(suggestRoomWordsSchema.safeParse({ ...base, room: "" }).success).toBe(false);
  });

  it("tidies an answer into one paragraph that fits a room's notes", () => {
    expect(roomWordsOf({ text: ' "A calm room.\n\nWarm light." ' })).toBe("A calm room. Warm light.");
    expect(roomWordsOf({ text: "x".repeat(1200) })).toHaveLength(1000);
    expect(roomWordsOf({ text: "  " })).toBeNull();
    expect(roomWordsOf({ rooms: [] })).toBeNull();
    expect(roomWordsOf(null)).toBeNull();
  });
});
