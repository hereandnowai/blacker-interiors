import { describe, expect, it } from "vitest";
import { formatMoney, minorDigits, minorToInput, parseMoneyToMinor } from "../src/index.js";

describe("minorDigits", () => {
  it("knows currencies with 2, 0 and 3 decimals (PRD 4.2)", () => {
    expect([minorDigits("INR"), minorDigits("AED"), minorDigits("JPY"), minorDigits("KWD")]).toEqual([
      2, 2, 0, 3,
    ]);
  });
});

describe("parseMoneyToMinor", () => {
  it("reads whole amounts with Indian or international grouping", () => {
    expect(parseMoneyToMinor("15,00,000", "INR")).toBe(150000000);
    expect(parseMoneyToMinor("1,500,000", "INR")).toBe(150000000);
    expect(parseMoneyToMinor(" 2 500 ", "AED")).toBe(250000);
  });

  it("pads or keeps decimals exactly, per currency", () => {
    expect(parseMoneyToMinor("1250.5", "INR")).toBe(125050);
    expect(parseMoneyToMinor("0.07", "INR")).toBe(7);
    expect(parseMoneyToMinor("1.05", "KWD")).toBe(1050);
    expect(parseMoneyToMinor("5000", "JPY")).toBe(5000);
    expect(parseMoneyToMinor("1.1", "INR")).toBe(110); // 1.1 * 100 is 110.00000000000001 as a float
  });

  it("reads Arabic-Indic, Tamil and Devanagari digits", () => {
    expect(parseMoneyToMinor("٥٠٠٠", "AED")).toBe(500000);
    expect(parseMoneyToMinor("௫௦௦", "INR")).toBe(50000);
    expect(parseMoneyToMinor("५००", "INR")).toBe(50000);
  });

  it("rejects negatives, words, too many decimals and amounts too large to hold exactly", () => {
    for (const bad of ["-5", "five", "", "1.234", "1..2", "1e5", "₹500", "5 lakh"]) {
      expect(parseMoneyToMinor(bad, "INR"), bad).toBeNull();
    }
    expect(parseMoneyToMinor("0.5", "JPY")).toBeNull();
    expect(parseMoneyToMinor("99999999999999999", "INR")).toBeNull();
  });
});

describe("minorToInput", () => {
  it("is the inverse of parsing", () => {
    expect(minorToInput(150000000, "INR")).toBe("1500000");
    expect(minorToInput(125050, "INR")).toBe("1250.50");
    expect(minorToInput(1050, "KWD")).toBe("1.050");
    expect(minorToInput(5000, "JPY")).toBe("5000");
    expect(minorToInput(7, "INR")).toBe("0.07");
    expect(minorToInput(-7, "INR")).toBe("-0.07");
    expect(minorToInput(-125050, "INR")).toBe("-1250.50");
    for (const [text, currency] of [
      ["1250.50", "INR"],
      ["0.07", "INR"],
      ["1.050", "KWD"],
    ] as const) {
      expect(minorToInput(parseMoneyToMinor(text, currency) ?? -1, currency)).toBe(text);
    }
  });
});

describe("formatMoney", () => {
  it("formats per locale and drops decimals on whole amounts", () => {
    expect(formatMoney(150000000, "INR", "en")).toBe("₹15,00,000");
    expect(formatMoney(125050, "INR", "en")).toBe("₹1,250.50");
    // Amounts below nothing (a credit note, more invoiced than a contract is worth), small ones too.
    expect(formatMoney(-1180000, "INR", "en")).toBe("-₹11,800");
    expect(formatMoney(-125050, "INR", "en")).toBe("-₹1,250.50");
    expect(formatMoney(-5, "INR", "en")).toBe("-₹0.05");
    expect(formatMoney(-50, "KWD", "en")).toMatch(/^-KWD\s0\.050$/);
    expect(formatMoney(5000, "JPY", "en")).toMatch(/5,000/);
    expect(formatMoney(250000, "AED", "ar")).toMatch(/[\d٠-٩]/);
  });

  it("keeps every digit of a large amount", () => {
    expect(formatMoney(900719925474099, "INR", "en")).toBe("₹90,07,19,92,54,740.99");
  });
});
