import { describe, expect, it } from "vitest";
import {
  CalcError,
  money,
  moneyToFixed,
  offerValue,
  packsToCover,
  packsToUnits,
  PurchaseError,
  purchaseOrderValue,
  stockCost,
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

describe("packsToUnits", () => {
  it("is the packs times what a pack holds, to the thousandth", () => {
    expect(packsToUnits("12", "32")).toBe("384");
    expect(packsToUnits("2.5", "50")).toBe("125");
    expect(packsToUnits("1", "1")).toBe("1");
    expect(packsToUnits("0.5", "0.25")).toBe("0.125");
    expect(packsToUnits("3", "0.333")).toBe("0.999");
    expect(packsToUnits("0.333", "0.333")).toBe("0.111"); // 0.110889
    expect(packsToUnits("1.5", "0.001")).toBe("0.002"); // 0.0015 goes up
  });

  it("refuses what is not a quantity of more than nothing", () => {
    for (const [packs, size] of [
      ["0", "32"],
      ["12", "0"],
      ["-1", "32"],
      ["many", "32"],
      ["1.2345", "1"],
    ] as const)
      expect(() => packsToUnits(packs, size)).toThrow(PurchaseError);
  });
});

describe("stockCost", () => {
  const inr = (minor: bigint) => money(minor, "INR");
  const fixed = (cost: ReturnType<typeof stockCost>) =>
    cost === null ? null : { last: moneyToFixed(cost.last), average: moneyToFixed(cost.average) };

  it("is nothing until something has come in at a price", () => {
    expect(stockCost([], "INR")).toBeNull();
    expect(stockCost([{ quantity: "40" }, { quantity: "-10" }], "INR")).toBeNull();
  });

  it("moves the average with what comes in at a price, and not with what goes out", () => {
    // 100 at 75.00, then 60 used, then 100 more at 81.00: 40 at 75 and 100 at 81 are 140 at 79.2857...
    const ledger = [
      { quantity: "100", unitCost: inr(7500n) },
      { quantity: "-60" },
      { quantity: "100", unitCost: inr(8100n) },
    ];
    expect(fixed(stockCost(ledger.slice(0, 1), "INR"))).toEqual({ last: "75.00", average: "75.00" });
    expect(fixed(stockCost(ledger.slice(0, 2), "INR"))).toEqual({ last: "75.00", average: "75.00" });
    expect(fixed(stockCost(ledger, "INR"))).toEqual({ last: "81.00", average: "79.29" });
    // What goes out afterwards leaves at the average.
    expect(fixed(stockCost([...ledger, { quantity: "-139" }], "INR"))).toEqual({
      last: "81.00",
      average: "79.29",
    });
  });

  it("takes stock that came in without a price at the average of the day", () => {
    // 10 counted with no price, then 10 bought at 50.00: the average is the one price that is known.
    expect(fixed(stockCost([{ quantity: "10" }, { quantity: "10", unitCost: inr(5000n) }], "INR"))).toEqual({
      last: "50.00",
      average: "50.00",
    });
    // 10 at 50.00, 10 back from a job with no price, 20 at 80.00: 20 at 50 and 20 at 80.
    expect(
      fixed(
        stockCost(
          [
            { quantity: "10", unitCost: inr(5000n) },
            { quantity: "10" },
            { quantity: "20", unitCost: inr(8000n) },
          ],
          "INR",
        ),
      ),
    ).toEqual({ last: "80.00", average: "65.00" });
  });

  it("starts again from the price that comes in when nothing was left", () => {
    expect(
      fixed(
        stockCost(
          [
            { quantity: "10", unitCost: inr(5000n) },
            { quantity: "-10" },
            { quantity: "5", unitCost: inr(9000n) },
          ],
          "INR",
        ),
      ),
    ).toEqual({ last: "90.00", average: "90.00" });
  });

  it("refuses a cost in another currency and a movement that is not a quantity", () => {
    expect(() => stockCost([{ quantity: "1", unitCost: money(100n, "AED") }], "INR")).toThrow(PurchaseError);
    expect(() => stockCost([{ quantity: "some" }], "INR")).toThrow(PurchaseError);
  });
});

describe("packsToCover", () => {
  it("is the whole packs that hold at least what is needed", () => {
    expect(packsToCover("100", "32")).toBe("4"); // 3.125 sheets
    expect(packsToCover("96", "32")).toBe("3"); // exactly three
    expect(packsToCover("96.001", "32")).toBe("4");
    expect(packsToCover("49.125", "50")).toBe("1");
    expect(packsToCover("0.5", "1")).toBe("1");
    expect(packsToCover("7", "1")).toBe("7");
    expect(packsToCover("1", "0.3")).toBe("4"); // 3.33...
    expect(packsToCover("0.001", "999")).toBe("1");
  });

  it("refuses what is not a quantity of more than nothing", () => {
    expect(() => packsToCover("0", "32")).toThrow(PurchaseError);
    expect(() => packsToCover("10", "0")).toThrow(PurchaseError);
    expect(() => packsToCover("some", "32")).toThrow(PurchaseError);
  });
});

describe("offerValue", () => {
  it("is the whole packs for each line at the price of a pack, added up before tax", () => {
    // 100 sq.ft of plywood and 49.125 hinges: four sheets at 2,400.00 and one box of 50 at 1,250.50.
    const sheets = offerValue("INR", [
      { id: "ply", needed: "100", price: "2400", packSize: "32" },
      { id: "hinge", needed: "49.125", price: "1250.50", packSize: "50" },
    ]);
    expect(sheets.lines.map((l) => [l.id, l.packs, moneyToFixed(l.amount)])).toEqual([
      ["ply", "4", "9600.00"],
      ["hinge", "1", "1250.50"],
    ]);
    expect(moneyToFixed(sheets.total)).toBe("10850.50");
  });

  it("shows that a lower price for a larger pack is not always the cheaper answer", () => {
    // 40 sq.ft needed. By the sheet of 32 at 2,400.00: two sheets, 4,800.00. By the square foot at 80.00: 3,200.00.
    const bySheet = offerValue("INR", [{ id: "ply", needed: "40", price: "2400", packSize: "32" }]);
    const byFoot = offerValue("INR", [{ id: "ply", needed: "40", price: "80", packSize: "1" }]);
    expect(moneyToFixed(bySheet.total)).toBe("4800.00"); // 75.00 a sq.ft, but 64 sq.ft are bought
    expect(moneyToFixed(byFoot.total)).toBe("3200.00");
    expect(offerValue("AED", []).total).toEqual(money(0n, "AED"));
  });
});
