import { describe, expect, it } from "vitest";
import { rowsOf } from "../src/lib/floor-plans";

describe("the room list of a plan that was typed", () => {
  it("comes back as it was typed: the two sizes on either side of the x", () => {
    const room = (name: string, type: string, stated: string | null) => ({
      key: name,
      name,
      type,
      area: "0",
      stated,
    });
    expect(
      rowsOf({
        rooms: [
          room("Bed room", "bedroom", `10'0" x 12'0"`),
          room("Study", "study", "10 x 8.5"),
          // A size that does not split in two stays in the width, for the person to put right.
          room("Odd", "other", "3 m"),
          room("Traced", "other", null),
        ],
      }),
    ).toEqual([
      { name: "Bed room", type: "bedroom", width: `10'0"`, length: `12'0"` },
      { name: "Study", type: "study", width: "10", length: "8.5" },
      { name: "Odd", type: "other", width: "3 m", length: "" },
      { name: "Traced", type: "other", width: "", length: "" },
    ]);
    expect(rowsOf({ rooms: [] })).toEqual([]);
  });
});
