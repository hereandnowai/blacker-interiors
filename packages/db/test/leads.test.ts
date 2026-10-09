import { describe, expect, it } from "vitest";
import { toPrefixQuery } from "../src/leads.js";

describe("toPrefixQuery", () => {
  it("turns each word into a quoted prefix term joined by AND", () => {
    expect(toPrefixQuery("anna nag")).toBe("'anna':* & 'nag':*");
    expect(toPrefixQuery("  Meena   ")).toBe("'Meena':*");
  });

  it("keeps Tamil and Arabic words, including combining marks", () => {
    expect(toPrefixQuery("அண்ணா நகர்")).toBe("'அண்ணா':* & 'நகர்':*");
    expect(toPrefixQuery("الخليج التجاري")).toBe("'الخليج':* & 'التجاري':*");
  });

  it("neutralises tsquery syntax and quotes instead of passing them through", () => {
    expect(toPrefixQuery("a & b | !c")).toBe("'a':* & 'b':* & 'c':*");
    expect(toPrefixQuery("o'brien <-> (x)")).toBe("'o':* & 'brien':* & 'x':*");
    expect(toPrefixQuery("':* | 'x")).toBe("'x':*");
  });

  it("keeps e-mail addresses and phone numbers as single terms", () => {
    expect(toPrefixQuery("meena@example.com")).toBe("'meena@example.com':*");
    expect(toPrefixQuery("+919884225678")).toBe("'919884225678':*");
  });

  it("returns null when nothing searchable is left, and caps the number of terms", () => {
    expect(toPrefixQuery("  &|! ")).toBeNull();
    expect(toPrefixQuery("a b c d e f g h i j")?.split(" & ")).toHaveLength(8);
  });
});
