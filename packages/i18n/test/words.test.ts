import { describe, expect, it } from "vitest";
import { amountInWords, numberInWords, wordsSystemFor } from "../src/words.js";

describe("numbers in words", () => {
  it("writes Indian numbers with lakh and crore", () => {
    const say = (n: bigint): string => numberInWords(n, "indian");
    expect(say(0n)).toBe("zero");
    expect(say(7n)).toBe("seven");
    expect(say(19n)).toBe("nineteen");
    expect(say(40n)).toBe("forty");
    expect(say(63n)).toBe("sixty-three");
    expect(say(100n)).toBe("one hundred");
    expect(say(101n)).toBe("one hundred and one");
    expect(say(999n)).toBe("nine hundred and ninety-nine");
    expect(say(1000n)).toBe("one thousand");
    expect(say(1005n)).toBe("one thousand and five");
    expect(say(21500n)).toBe("twenty-one thousand five hundred");
    expect(say(100000n)).toBe("one lakh");
    expect(say(100005n)).toBe("one lakh and five");
    expect(say(1803363n)).toBe("eighteen lakh three thousand three hundred and sixty-three");
    expect(say(10000000n)).toBe("one crore");
    expect(say(12345678n)).toBe(
      "one crore twenty-three lakh forty-five thousand six hundred and seventy-eight",
    );
    expect(say(1234567890n)).toBe(
      "one hundred and twenty-three crore forty-five lakh sixty-seven thousand eight hundred and ninety",
    );
    expect(say(250000000000n)).toBe("twenty-five thousand crore");
  });

  it("writes international numbers with million and billion", () => {
    const say = (n: bigint): string => numberInWords(n, "international");
    expect(say(0n)).toBe("zero");
    expect(say(999n)).toBe("nine hundred and ninety-nine");
    expect(say(1000n)).toBe("one thousand");
    expect(say(1001n)).toBe("one thousand and one");
    expect(say(87942n)).toBe("eighty-seven thousand nine hundred and forty-two");
    expect(say(1803363n)).toBe("one million eight hundred and three thousand three hundred and sixty-three");
    expect(say(1000005n)).toBe("one million and five");
    expect(say(2000000000n)).toBe("two billion");
    expect(say(1000000000000n)).toBe("one trillion");
    expect(() => say(10n ** 21n)).toThrow(/too large/);
    expect(() => say(-1n)).toThrow(/zero up/);
  });

  it("writes Arabic numbers", () => {
    expect(numberInWords(0n, "arabic")).toBe("صفر");
    expect(numberInWords(363n, "arabic")).toBe("ثلاثمئة وثلاثة وستون");
    expect(numberInWords(87942n, "arabic")).toBe("سبعة وثمانون ألفاً وتسعمئة واثنان وأربعون");
  });
});

describe("amounts in words", () => {
  it("writes the reference estimate's total the Indian way (PRD 12.1)", () => {
    expect(amountInWords(180336300n, "INR", "indian")).toBe(
      "Eighteen lakh three thousand three hundred and sixty-three rupees only",
    );
    // Before rounding, with its fifty paise.
    expect(amountInWords(180336250n, "INR", "indian")).toBe(
      "Eighteen lakh three thousand three hundred and sixty-two rupees and fifty paise only",
    );
  });

  it("uses singular and plural, and leaves out a part that is zero", () => {
    expect(amountInWords(100n, "INR", "indian")).toBe("One rupee only");
    expect(amountInWords(101n, "INR", "indian")).toBe("One rupee and one paisa only");
    expect(amountInWords(50n, "INR", "indian")).toBe("Fifty paise only");
    expect(amountInWords(0n, "INR", "indian")).toBe("Zero rupees only");
    expect(amountInWords(200000n, "USD", "international")).toBe("Two thousand dollars only");
    expect(amountInWords(101n, "GBP", "international")).toBe("One pound and one penny only");
    expect(amountInWords(8794215n, "AED", "international")).toBe(
      "Eighty-seven thousand nine hundred and forty-two dirhams and fifteen fils only",
    );
  });

  it("follows the currency's own number of decimals", () => {
    expect(amountInWords(1235n, "JPY", "international")).toBe(
      "One thousand two hundred and thirty-five yen only",
    );
    expect(amountInWords(1235n, "KWD", "international")).toBe(
      "One dinar and two hundred and thirty-five fils only",
    );
    expect(amountInWords(5000n, "OMR", "international")).toBe("Five rials only");
  });

  it("names a currency it has no words for by its code", () => {
    expect(amountInWords(12345n, "CHF", "international")).toBe(
      "One hundred and twenty-three CHF and forty-five CHF minor units only",
    );
    expect(amountInWords(12300n, "CHF", "arabic")).toContain("CHF");
  });

  it("writes Arabic amounts with the noun in the form the number asks for", () => {
    expect(amountInWords(100n, "AED", "arabic")).toBe("درهم واحد فقط لا غير");
    expect(amountInWords(200n, "AED", "arabic")).toBe("درهمان فقط لا غير");
    expect(amountInWords(500n, "AED", "arabic")).toBe("خمسة دراهم فقط لا غير");
    expect(amountInWords(1500n, "AED", "arabic")).toBe("خمسة عشر درهمًا فقط لا غير");
    expect(amountInWords(10000n, "AED", "arabic")).toBe("مئة درهم فقط لا غير");
    expect(amountInWords(8794215n, "AED", "arabic")).toBe(
      "سبعة وثمانون ألفاً وتسعمئة واثنان وأربعون درهمًا وخمسة عشر فلسًا فقط لا غير",
    );
    expect(amountInWords(50n, "AED", "arabic")).toBe("خمسون فلسًا فقط لا غير");
    expect(amountInWords(0n, "AED", "arabic")).toBe("صفر درهم فقط لا غير");
    expect(amountInWords(100n, "INR", "arabic")).toBe("روبية واحدة فقط لا غير");
    expect(amountInWords(101n, "SAR", "arabic")).toBe("ريال واحد وهللة واحدة فقط لا غير");
    expect(() => amountInWords(-1n, "AED", "arabic")).toThrow(/zero up/);
  });

  it("picks the system from the language and the country", () => {
    expect(wordsSystemFor("en", "IN")).toBe("indian");
    expect(wordsSystemFor("ta", " in ")).toBe("indian");
    expect(wordsSystemFor("en", "AE")).toBe("international");
    expect(wordsSystemFor("ar", "AE")).toBe("arabic");
    expect(wordsSystemFor("ar", "IN")).toBe("arabic");
  });
});
