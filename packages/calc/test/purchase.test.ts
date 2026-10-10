import { describe, expect, it } from "vitest";
import { money, PurchaseError, unitPriceOfPack } from "../src/index.js";

describe("unitPriceOfPack", () => {
  const inr = (minor: bigint) => money(minor, "INR");

  it("is the pack's price shared over what the pack holds", () => {
    // A sheet of 32 sq.ft at 2,400.00 is 75.00 a sq.ft; a box of 50 hinges at 1,250.00 is 25.00 each.
    expect(unitPriceOfPack(inr(240000n), "32")).toEqual(inr(7500n));
    expect(unitPriceOfPack(inr(125000n), "50")).toEqual(inr(2500n));
    // Sold by the item's own unit: the price itself.
    expect(unitPriceOfPack(inr(7550n), "1")).toEqual(inr(7550n));
    // A pack that holds less than one unit.
    expect(unitPriceOfPack(inr(1000n), "0.5")).toEqual(inr(2000n));
  });

  it("rounds once, to the currency's minor unit, half up", () => {
    expect(unitPriceOfPack(inr(100000n), "3")).toEqual(inr(33333n)); // 333.333...
    expect(unitPriceOfPack(inr(100000n), "32")).toEqual(inr(3125n)); // 31.25 exactly
    expect(unitPriceOfPack(inr(1001n), "8")).toEqual(inr(125n)); // 1.25125
    expect(unitPriceOfPack(inr(1004n), "8")).toEqual(inr(126n)); // 1.255 goes up
    expect(unitPriceOfPack(money(1000n, "KWD"), "3")).toEqual(money(333n, "KWD")); // three decimals
    expect(unitPriceOfPack(inr(0n), "32")).toEqual(inr(0n));
  });

  it("refuses a pack size that is not a quantity of more than nothing", () => {
    for (const size of ["0", "0.000", "-1", "abc", "1.2345", ""])
      expect(() => unitPriceOfPack(inr(100n), size)).toThrow(PurchaseError);
  });
});
