import { describe, expect, it } from "vitest";
import { countryOf } from "../src/ai/ai-jobs.service.js";

describe("the country the edge reports", () => {
  it("is a two-letter code, or nothing", () => {
    expect(countryOf("de")).toBe("DE");
    expect(countryOf(" IN ")).toBe("IN");
    expect(countryOf("XX")).toBeNull(); // unknown
    expect(countryOf("T1")).toBeNull(); // Tor
    expect(countryOf("Germany")).toBeNull();
    expect(countryOf("")).toBeNull();
    expect(countryOf(undefined)).toBeNull();
  });
});
