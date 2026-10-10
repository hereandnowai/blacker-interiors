import { describe, expect, it } from "vitest";
import {
  CalcError,
  money,
  moneyToFixed,
  PurchaseError,
  purchaseOrderValue,
  unitPriceOfPack,
  type InvoiceAmounts,
} from "../src/index.js";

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

describe("purchaseOrderValue", () => {
  const read = (a: InvoiceAmounts) => ({
    taxable: moneyToFixed(a.taxable),
    taxes: a.groups.flatMap((g) => g.components.map((c) => `${c.name} ${c.rate}% ${moneyToFixed(c.amount)}`)),
    total: moneyToFixed(a.total),
  });
  const GST = { regime: "in-gst", defaultRate: "18" } as const;
  const LINES = [
    { id: "0", packs: "12", price: "2400" }, // 12 sheets
    { id: "1", packs: "2.5", price: "1250.50" }, // two and a half boxes
  ];

  it("is each line's packs times the price of a pack, with tax on top as on a quote", () => {
    const order = purchaseOrderValue({ currency: "INR", tax: GST, lines: LINES });
    expect(order.lines.map((l) => [l.id, moneyToFixed(l.amount)])).toEqual([
      ["0", "28800.00"],
      ["1", "3126.25"],
    ]);
    // 31,926.25 at 18%: 5,746.725, which the engine rounds and halves as it does on a quote.
    expect(read(order.amounts)).toEqual({
      taxable: "31926.25",
      taxes: ["CGST 9% 2873.37", "SGST 9% 2873.36"],
      total: "37672.98",
    });
    expect(order.amounts.rounding.minor).toBe(0n);
  });

  it("carries integrated tax from a vendor in another state, and none from one that charges none", () => {
    const other = purchaseOrderValue({ currency: "INR", tax: { ...GST, sameState: false }, lines: LINES });
    expect(read(other.amounts)).toEqual({
      taxable: "31926.25",
      taxes: ["IGST 18% 5746.73"],
      total: "37672.98",
    });
    const unregistered = purchaseOrderValue({
      currency: "INR",
      tax: { ...GST, charged: false },
      lines: LINES,
    });
    expect(moneyToFixed(unregistered.amounts.total)).toBe("31926.25");
    expect(unregistered.amounts.tax.minor).toBe(0n);
    const none = purchaseOrderValue({ currency: "INR", lines: LINES });
    expect(read(none.amounts)).toEqual({ taxable: "31926.25", taxes: [], total: "31926.25" });
    expect(
      read(
        purchaseOrderValue({ currency: "INR", tax: { regime: "none", defaultRate: "0" }, lines: LINES })
          .amounts,
      ),
    ).toEqual({ taxable: "31926.25", taxes: [], total: "31926.25" });
  });

  it("takes a rate of a line's own, and VAT in dirhams", () => {
    const mixed = purchaseOrderValue({
      currency: "INR",
      tax: GST,
      lines: [
        { id: "0", packs: "10", price: "100" },
        { id: "1", packs: "10", price: "100", taxRate: "12" },
        { id: "2", packs: "1", price: "50", taxRate: "12" },
      ],
    });
    expect(moneyToFixed(mixed.amounts.taxable)).toBe("2050.00");
    // 1,000.00 at 18% and 1,050.00 at 12%.
    expect(moneyToFixed(mixed.amounts.tax)).toBe("306.00");
    expect(mixed.amounts.groups.map((g) => [g.rate, moneyToFixed(g.taxable)]).sort()).toEqual([
      ["12", "1050.00"],
      ["18", "1000.00"],
    ]);
    const uae = purchaseOrderValue({
      currency: "AED",
      tax: { regime: "ae-vat", defaultRate: "5" },
      lines: [{ id: "0", packs: "3", price: "199.99" }],
    });
    expect(read(uae.amounts)).toEqual({ taxable: "599.97", taxes: ["VAT 5% 30.00"], total: "629.97" });
  });

  it("is nothing without lines, and refuses a line that is not a quantity at a price", () => {
    const empty = purchaseOrderValue({ currency: "INR", tax: GST, lines: [] });
    expect(empty.lines).toEqual([]);
    expect(empty.amounts.total.minor).toBe(0n);
    const bad = () =>
      purchaseOrderValue({
        currency: "INR",
        tax: GST,
        lines: [
          { id: "0", packs: "1", price: "100" },
          { id: "1", packs: "many", price: "100" },
        ],
      });
    expect(bad).toThrow(CalcError);
    try {
      bad();
    } catch (err) {
      expect((err as CalcError).lineId).toBe("1");
    }
    expect(() =>
      purchaseOrderValue({ currency: "INR", tax: GST, lines: [{ id: "0", packs: "1", price: "-5" }] }),
    ).toThrow(CalcError);
  });
});
