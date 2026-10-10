import { describe, expect, it } from "vitest";
import {
  computeQuote,
  contractValue,
  creditFor,
  InvoiceError,
  moneySummary,
  payableNow,
  paymentState,
  money,
  moneyToFixed,
  remainingValue,
  retentionOn,
  splitValue,
  sumAmounts,
  upiPaymentUri,
  type InvoiceAmounts,
  type QuoteInput,
} from "../src/index.js";
import { BLACKER_216_4, UAE_216_4, UAE_216_4_EXPECTED } from "./fixtures/blacker-216-4.js";

const GST = {
  regime: "in-gst",
  pricesIncludeTax: false,
  defaultRate: "18",
  supplierState: "TN",
  placeOfSupply: "TN",
} as const;
const blacker = (over: Partial<QuoteInput> = {}) =>
  contractValue(computeQuote({ ...BLACKER_216_4, tax: GST, ...over }));
const SCHEDULE = [
  { id: "advance", weight: "60" },
  { id: "dispatch", weight: "30" },
  { id: "completion", weight: "10" },
];
/** An amount's figures as rupees with two decimals, for reading. */
const read = (a: InvoiceAmounts) => ({
  taxable: moneyToFixed(a.taxable),
  taxes: a.groups.flatMap((g) => g.components.map((c) => `${c.name} ${c.rate}% ${moneyToFixed(c.amount)}`)),
  rounding: moneyToFixed(a.rounding),
  total: moneyToFixed(a.total),
});

describe("the reference estimate as a contract (PRD 12.1)", () => {
  it("is worth what the quote was worked out at, taken apart", () => {
    expect(read(blacker())).toEqual({
      taxable: "1803362.50",
      taxes: ["CGST 9% 162302.63", "SGST 9% 162302.62"],
      rounding: "0.25",
      total: "2127968.00",
    });
  });

  it("is billed 60 / 30 / 10: each invoice is the promised amount, and every column adds up to the contract", () => {
    const value = blacker();
    const invoices = splitValue(value, SCHEDULE);
    expect(invoices.map((i) => [i.id, read(i)])).toEqual([
      [
        "advance",
        {
          taxable: "1082017.50",
          taxes: ["CGST 9% 97381.58", "SGST 9% 97381.57"],
          rounding: "0.15",
          total: "1276780.80",
        },
      ],
      [
        "dispatch",
        {
          taxable: "541008.75",
          taxes: ["CGST 9% 48690.79", "SGST 9% 48690.79"],
          rounding: "0.07",
          total: "638390.40",
        },
      ],
      [
        "completion",
        {
          taxable: "180336.25",
          taxes: ["CGST 9% 16230.26", "SGST 9% 16230.26"],
          rounding: "0.03",
          total: "212796.80",
        },
      ],
    ]);
    // The same amounts the quote's payment schedule printed.
    const quote = computeQuote({ ...BLACKER_216_4, tax: GST });
    expect(invoices.map((i) => i.total.minor)).toEqual(quote.schedule.map((m) => m.amount.minor));
    // Added up again, the invoices are the contract, figure by figure.
    expect(read(sumAmounts("INR", invoices))).toEqual(read(value));
    expect(remainingValue(value, invoices).total.minor).toBe(0n);
  });

  it("works the same without tax, with prices that include tax, and with tax at more than one rate", () => {
    const plain = contractValue(computeQuote(BLACKER_216_4));
    expect(read(plain)).toEqual({ taxable: "1803362.50", taxes: [], rounding: "0.50", total: "1803363.00" });
    const parts = splitValue(plain, SCHEDULE);
    expect(parts.map((p) => moneyToFixed(p.total))).toEqual(["1082017.80", "541008.90", "180336.30"]);
    expect(read(sumAmounts("INR", parts))).toEqual(read(plain));

    const inclusive = blacker({ tax: { ...GST, pricesIncludeTax: true } });
    expect(moneyToFixed(inclusive.total)).toBe("1803363.00"); // the same money; the tax is inside it
    expect(inclusive.taxable.minor + inclusive.tax.minor + inclusive.rounding.minor).toBe(
      inclusive.total.minor,
    );
    expect(read(sumAmounts("INR", splitValue(inclusive, SCHEDULE)))).toEqual(read(inclusive));

    const mixed = contractValue(
      computeQuote({
        currency: "INR",
        lengthUnit: "ft",
        areaUnit: "sqft",
        tax: { ...GST, rates: { "9403": "18", "9954": "12" } },
        sections: [
          {
            id: "s",
            title: "Room",
            lines: [
              { id: "a", description: "Wardrobe", kind: "lump_sum", amount: "1000.01", taxCode: "9403" },
              { id: "b", description: "Civil", kind: "lump_sum", amount: "333.33", taxCode: "9954" },
            ],
          },
        ],
      }),
    );
    expect(mixed.groups.map((g) => g.rate)).toEqual(["12", "18"]);
    const thirds = splitValue(mixed, [
      { id: "1", weight: "33.3333" },
      { id: "2", weight: "33.3333" },
      { id: "3", weight: "33.3334" },
    ]);
    expect(read(sumAmounts("INR", thirds))).toEqual(read(mixed));
    for (const part of thirds)
      expect(part.taxable.minor + part.tax.minor + part.rounding.minor).toBe(part.total.minor);
  });

  it("is the same for the UAE workspace, in dirhams with 5% VAT", () => {
    const value = contractValue(computeQuote(UAE_216_4));
    expect(moneyToFixed(value.total)).toBe(UAE_216_4_EXPECTED.payable);
    const invoices = splitValue(value, SCHEDULE);
    expect(invoices.map((i) => moneyToFixed(i.total))).toEqual(Object.values(UAE_216_4_EXPECTED.schedule));
    expect(read(sumAmounts("AED", invoices))).toEqual(read(value));
    expect(invoices[0]?.groups[0]?.components.map((c) => c.name)).toEqual(["VAT"]);
  });
});

describe("sharing a value", () => {
  it("takes weights that are not percentages, gives nothing to a part of zero, and refuses what makes no sense", () => {
    const value = blacker();
    const [none, all] = splitValue(value, [
      { id: "none", weight: "0" },
      { id: "all", weight: "7" },
    ]);
    expect(none?.total.minor).toBe(0n);
    expect(read(all ?? value)).toEqual(read(value));
    for (const bad of [
      [],
      [{ id: "a", weight: "0" }],
      [{ id: "a", weight: "-1" }],
      [{ id: "a", weight: "half" }],
      [
        { id: "a", weight: "1" },
        { id: "a", weight: "1" },
      ],
    ])
      expect(() => splitValue(value, bad), JSON.stringify(bad)).toThrow(InvoiceError);
  });
});

describe("credit notes", () => {
  const [advance] = splitValue(blacker(), SCHEDULE);
  if (!advance) throw new Error("no invoice");

  it("take a whole invoice back, figure by figure", () => {
    const credit = creditFor(advance);
    expect(read(credit)).toEqual({
      taxable: "-1082017.50",
      taxes: ["CGST 9% -97381.58", "SGST 9% -97381.57"],
      rounding: "-0.15",
      total: "-1276780.80",
    });
    expect(sumAmounts("INR", [advance, credit]).total.minor).toBe(0n);
    expect(read(creditFor(advance, advance.total))).toEqual(read(credit));
  });

  it("take part of an invoice back in proportion, to the paisa", () => {
    const credit = creditFor(advance, money(11800000n, "INR")); // 1,18,000.00 of it
    expect(read(credit)).toEqual({
      taxable: "-100000.00",
      taxes: ["CGST 9% -9000.00", "SGST 9% -9000.00"],
      rounding: "0.00",
      total: "-118000.00",
    });
    const odd = creditFor(advance, money(100001n, "INR")); // 1,000.01: the odd paisa goes somewhere, once
    expect(odd.total.minor).toBe(-100001n);
    expect(odd.taxable.minor + odd.tax.minor).toBe(-100001n);
  });

  it("are for more than nothing, at most the invoice, in its currency", () => {
    expect(() => creditFor(advance, money(0n, "INR"))).toThrow(/more than nothing/);
    expect(() => creditFor(advance, money(advance.total.minor + 1n, "INR"))).toThrow(InvoiceError);
    expect(() => creditFor(advance, money(100n, "AED"))).toThrow(/currency/);
  });
});

describe("a change order", () => {
  it("leaves the rest of the new value to be shared over the milestones that are left", () => {
    const [advance, dispatch] = splitValue(blacker(), SCHEDULE);
    if (!advance || !dispatch) throw new Error("no invoices");
    // After the advance was billed, a swing is added: 10,000 more before tax.
    const bigger = blacker({
      sections: [
        ...BLACKER_216_4.sections,
        {
          id: "extra",
          title: "Extra",
          lines: [{ id: "swing", description: "Swing", kind: "lump_sum", amount: "10000" }],
        },
      ],
    });
    expect(moneyToFixed(bigger.total)).toBe("2139768.00");
    const left = remainingValue(bigger, [advance]);
    expect(moneyToFixed(left.total)).toBe("862987.20"); // 21,39,768.00 less the 12,76,780.80 already billed
    const rest = splitValue(left, [
      { id: "dispatch", weight: "30" },
      { id: "completion", weight: "10" },
    ]);
    expect(rest.map((r) => moneyToFixed(r.total))).toEqual(["647240.40", "215746.80"]);
    // Everything billed, old and new, is the new contract value, figure by figure.
    expect(read(sumAmounts("INR", [advance, ...rest]))).toEqual(read(bigger));

    // Taken down below what was already billed: that needs a credit note, and says so.
    const tiny = contractValue(
      computeQuote({
        ...BLACKER_216_4,
        tax: GST,
        sections: [
          {
            id: "only",
            title: "Only",
            lines: [{ id: "x", description: "X", kind: "lump_sum", amount: "1000" }],
          },
        ],
      }),
    );
    expect(() => remainingValue(tiny, [advance])).toThrow(/credit note/);
    expect(remainingValue(tiny, [advance, creditFor(advance)]).total.minor).toBe(tiny.total.minor);
    expect(() => remainingValue(bigger, [contractValue(computeQuote(UAE_216_4))])).toThrow(
      /cannot be combined/,
    );
  });
});

describe("retention", () => {
  it("holds a percentage back from each invoice, adding up exactly", () => {
    const invoices = splitValue(blacker(), SCHEDULE);
    const held = retentionOn(invoices, "5");
    expect(held.map((h) => [h.id, moneyToFixed(h.retained), moneyToFixed(h.dueNow)])).toEqual([
      ["advance", "63839.04", "1212941.76"],
      ["dispatch", "31919.52", "606470.88"],
      ["completion", "10639.84", "202156.96"],
    ]);
    expect(held.reduce((sum, h) => sum + h.retained.minor, 0n)).toBe(10639840n); // 5% of 21,27,968.00
    expect(retentionOn(invoices, "0").every((h) => h.retained.minor === 0n)).toBe(true);
    expect(retentionOn([], "5")).toEqual([]);
    expect(() => retentionOn(invoices, "101")).toThrow(InvoiceError);
    expect(() => retentionOn(invoices, "five")).toThrow(InvoiceError);
    // An odd percentage of odd amounts still adds up to the one rounded whole.
    const odd = retentionOn(
      [
        { id: "a", total: money(33333n, "INR") },
        { id: "b", total: money(33333n, "INR") },
        { id: "c", total: money(33334n, "INR") },
      ],
      "2.5",
    );
    expect(odd.map((o) => o.retained.minor)).toEqual([833n, 833n, 834n]);
  });
});

describe("the UPI payment text", () => {
  const request = {
    payeeAddress: "blacker@okbank",
    payeeName: "Blacker Interiors",
    amount: money(127678080n, "INR"),
  };

  it("says who is paid, how much and for which invoice, encoded as the UPI specification asks", () => {
    expect(upiPaymentUri({ ...request, reference: "INV/26-27/0001", note: "Advance, 216/4" })).toBe(
      "upi://pay?pa=blacker%40okbank&pn=Blacker%20Interiors&am=1276780.80&cu=INR&tr=INV%2F26-27%2F0001&tn=Advance%2C%20216%2F4",
    );
    // Without a note the reference is the note; odd characters in a reference become dashes.
    expect(upiPaymentUri({ ...request, reference: "INV 26#1" })).toContain("tr=INV-26-1&tn=INV-26-1");
  });

  it("is for rupees, a real UPI ID, a name and a short reference", () => {
    expect(() => upiPaymentUri({ ...request, reference: "X", amount: money(100n, "AED") })).toThrow(/rupees/);
    expect(() => upiPaymentUri({ ...request, reference: "X", amount: money(0n, "INR") })).toThrow(
      InvoiceError,
    );
    for (const payeeAddress of ["blacker", "@okbank", "a b@okbank", "blacker@", "blacker@ok bank"])
      expect(() => upiPaymentUri({ ...request, reference: "X", payeeAddress }), payeeAddress).toThrow(
        /UPI ID/,
      );
    expect(() => upiPaymentUri({ ...request, reference: "X", payeeName: " " })).toThrow(/name/);
    expect(() => upiPaymentUri({ ...request, reference: "" })).toThrow(/reference/);
    expect(() => upiPaymentUri({ ...request, reference: "X".repeat(36) })).toThrow(/reference/);
  });
});

describe("payments against an invoice", () => {
  const inr = (minor: bigint) => ({ minor, currency: "INR" });
  const total = inr(127678080n); // 12,76,780.80

  it("leave it unpaid, partly paid or paid, with what is still outstanding", () => {
    expect(paymentState(total, [])).toEqual({ paid: inr(0n), outstanding: total, state: "unpaid" });
    expect(paymentState(total, [inr(100000000n)])).toEqual({
      paid: inr(100000000n),
      outstanding: inr(27678080n),
      state: "part_paid",
    });
    expect(paymentState(total, [inr(100000000n), inr(27678079n)]).state).toBe("part_paid");
    expect(paymentState(total, [inr(100000000n), inr(27678080n)])).toEqual({
      paid: total,
      outstanding: inr(0n),
      state: "paid",
    });
  });

  it("cannot come to more than the invoice, be nothing or less, or be in another currency", () => {
    const code = (run: () => unknown): string => {
      try {
        run();
      } catch (err) {
        return err instanceof InvoiceError ? err.code : "other";
      }
      return "none";
    };
    expect(code(() => paymentState(total, [inr(127678081n)]))).toBe("over_paid");
    expect(code(() => paymentState(total, [total, inr(1n)]))).toBe("over_paid");
    expect(code(() => paymentState(total, [inr(0n)]))).toBe("over_paid");
    expect(code(() => paymentState(total, [inr(-100n)]))).toBe("over_paid");
    expect(code(() => paymentState(total, [{ minor: 100n, currency: "AED" }]))).toBe("currency_mismatch");
  });
});

describe("what is payable now while a retention is held", () => {
  const inr = (minor: bigint) => ({ minor, currency: "INR" });

  it("is what is outstanding less what is held back, and never less than nothing", () => {
    // An invoice of 12,76,780.80 with 63,839.04 held back until handover.
    expect(payableNow(inr(127678080n), inr(6383904n))).toEqual(inr(121294176n));
    // Partly paid: less is outstanding, the same is held.
    expect(payableNow(inr(27678080n), inr(6383904n))).toEqual(inr(21294176n));
    // Paid down to the held part or below it: nothing is due until handover.
    expect(payableNow(inr(6383904n), inr(6383904n))).toEqual(inr(0n));
    expect(payableNow(inr(100n), inr(6383904n))).toEqual(inr(0n));
    // Released: nothing is held, everything outstanding is due.
    expect(payableNow(inr(6383904n), inr(0n))).toEqual(inr(6383904n));
  });

  it("refuses another currency and a held amount below nothing", () => {
    expect(() => payableNow(inr(100n), { minor: 1n, currency: "AED" })).toThrow(InvoiceError);
    expect(() => payableNow(inr(100n), inr(-1n))).toThrow(InvoiceError);
  });
});

describe("moneySummary", () => {
  const inr = (minor: bigint) => money(minor, "INR");
  // The reference contract: 21,27,968.00, with its 60% and 30% invoices issued and 5% of each held back.
  const VALUE = inr(212796800n);
  const ADVANCE = { total: inr(127678080n), paid: inr(100000000n), held: inr(6383904n) };
  const DISPATCH = { total: inr(63839040n), paid: inr(0n), held: inr(3191952n) };

  it("is the contract's value and nothing else before anything is invoiced", () => {
    expect(moneySummary(VALUE, [])).toEqual({
      value: VALUE,
      invoiced: inr(0n),
      toInvoice: VALUE,
      received: inr(0n),
      outstanding: inr(0n),
      held: inr(0n),
      dueNow: inr(0n),
    });
  });

  it("adds up what each invoice says: invoiced, received, outstanding, held back and due now", () => {
    const sum = moneySummary(VALUE, [ADVANCE, DISPATCH]);
    expect(sum).toEqual({
      value: VALUE,
      invoiced: inr(191517120n),
      toInvoice: inr(21279680n),
      received: inr(100000000n),
      outstanding: inr(91517120n),
      held: inr(9575856n),
      dueNow: inr(81941264n),
    });
    // The parts say the same as the whole.
    expect(sum.invoiced.minor + sum.toInvoice.minor).toBe(sum.value.minor);
    expect(sum.received.minor + sum.outstanding.minor).toBe(sum.invoiced.minor);
    expect(sum.held.minor + sum.dueNow.minor).toBe(sum.outstanding.minor);
  });

  it("holds back no more of an invoice than is outstanding of it", () => {
    // Paid down to below the held part: what is left is all held, and nothing is due now.
    const nearly = { total: inr(127678080n), paid: inr(127000000n), held: inr(6383904n) };
    expect(moneySummary(VALUE, [nearly])).toMatchObject({
      outstanding: inr(678080n),
      held: inr(678080n),
      dueNow: inr(0n),
    });
    // Released at handover: nothing is held, all that is outstanding is due.
    const released = { ...ADVANCE, held: inr(0n) };
    expect(moneySummary(VALUE, [released])).toMatchObject({ held: inr(0n), dueNow: inr(27678080n) });
  });

  it("counts an invoice that was taken back in full as nothing", () => {
    const credited = { total: inr(0n), paid: inr(0n), held: inr(3191952n) };
    expect(moneySummary(VALUE, [ADVANCE, credited])).toEqual(moneySummary(VALUE, [ADVANCE]));
  });

  it("says so when more has been invoiced than the contracts are now worth", () => {
    expect(moneySummary(inr(100000000n), [ADVANCE]).toInvoice).toEqual(inr(-27678080n));
  });

  it("works in a currency with three decimals", () => {
    const kwd = (minor: bigint) => money(minor, "KWD");
    expect(
      moneySummary(kwd(1000000n), [{ total: kwd(600000n), paid: kwd(250500n), held: kwd(0n) }]),
    ).toMatchObject({ toInvoice: kwd(400000n), outstanding: kwd(349500n), dueNow: kwd(349500n) });
  });

  it("refuses an invoice in another currency, and more paid than the invoice is for", () => {
    const aed = { total: money(100n, "AED"), paid: money(0n, "AED"), held: money(0n, "AED") };
    expect(() => moneySummary(VALUE, [aed])).toThrow(InvoiceError);
    expect(() => moneySummary(VALUE, [{ ...DISPATCH, paid: inr(63839041n) }])).toThrow(InvoiceError);
  });
});
