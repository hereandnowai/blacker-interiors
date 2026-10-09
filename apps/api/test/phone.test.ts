import { describe, expect, it } from "vitest";
import { toE164 } from "../src/common/phone.js";

describe("toE164", () => {
  it("uses the tenant's country when the number has no country code", () => {
    expect(toE164("98842 25678", "IN")).toBe("+919884225678");
    expect(toE164("050 123 4567", "AE")).toBe("+971501234567");
  });

  it("keeps an explicit country code regardless of the tenant's country", () => {
    expect(toE164("+971 50 123 4567", "IN")).toBe("+971501234567");
    expect(toE164("+91-98842-25678", "AE")).toBe("+919884225678");
  });

  it("accepts the padded region the database returns for char(2) columns", () => {
    expect(toE164("9884225678", "in ")).toBe("+919884225678");
  });

  it("rejects text that is not a valid number", () => {
    expect(toE164("12345", "IN")).toBeNull();
    expect(toE164("call me", "IN")).toBeNull();
    expect(toE164("", "IN")).toBeNull();
  });
});
