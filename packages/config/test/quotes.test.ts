import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createQuoteSchema,
  DEFAULT_DISCOUNT_LIMITS,
  DEFAULT_ROLE_PERMISSIONS,
  discountLimitFor,
  discountLimitsSchema,
  EDITABLE_QUOTE_STATUSES,
  formatQuoteNumber,
  QUOTE_ACTIONS,
  QUOTE_TRANSITIONS,
  quoteStepSchema,
  REVISABLE_QUOTE_STATUSES,
  withinDiscountLimit,
  QUOTE_LINE_KINDS,
  QUOTE_ROUNDINGS,
  QUOTE_STATUSES,
  quoteContentSchema,
  quoteLineSchema,
  ROLE_KEYS,
} from "../src/index.js";

const sql = readFileSync(
  fileURLToPath(new URL("../../db/migrations/0022_quotes.sql", import.meta.url)),
  "utf8",
);
const listAfter = (column: string): string[] => {
  const match = new RegExp(`${column} IN\\s*\\(([^)]*)\\)`).exec(sql);
  return (match?.[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
};

describe("quote vocabulary", () => {
  it("matches the CHECK constraints of the quote tables exactly", () => {
    expect(listAfter("status")).toEqual([...QUOTE_STATUSES]);
    expect(listAfter("\\(kind")).toEqual([...QUOTE_LINE_KINDS]); // not discount_kind
    expect(listAfter("rounding")).toEqual([...QUOTE_ROUNDINGS]);
    expect(EDITABLE_QUOTE_STATUSES).toEqual(["draft"]);
  });

  it("numbers quotes by year, four digits at least", () => {
    expect(formatQuoteNumber("Q", 2026, 1)).toBe("Q-2026-0001");
    expect(formatQuoteNumber("BI", 2026, 12345)).toBe("BI-2026-12345");
  });

  it("lets sales and the estimator write quotes, managers approve, and nobody on site read them", () => {
    const having = (p: string): string[] =>
      ROLE_KEYS.filter((r) => (DEFAULT_ROLE_PERMISSIONS[r] as readonly string[]).includes(p));
    expect(having("quotes.write")).toEqual(["owner_admin", "sales_manager", "sales_executive", "estimator"]);
    expect(having("quotes.approve")).toEqual(["owner_admin", "sales_manager"]);
    expect(having("quotes.delete")).toEqual(["owner_admin", "sales_manager"]);
    expect(ROLE_KEYS.filter((r) => !having("quotes.read").includes(r))).toEqual([
      "site_supervisor",
      "procurement",
    ]);
  });
});

describe("quote content", () => {
  const line = {
    description: "Loft",
    kind: "measured",
    width: "26",
    height: "2.75",
    rate: "950",
    unit: "sqft",
  };

  it("accepts the reference estimate's kind of content and fills in what was left out", () => {
    const parsed = quoteContentSchema.parse({
      reference: " 216/4 ",
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      rounding: "unit",
      schedule: [
        { label: "Main advance", percent: "60" },
        { label: "After dispatch", percent: "30" },
        { label: "On completion", percent: "10" },
      ],
      terms: [{ heading: "Taxes", items: ["GST 18% EXTRA as applicable."] }],
      materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
      sections: [
        {
          title: "Kitchen",
          serial: 1,
          lines: [line, { description: "Civil works", kind: "lump_sum", amount: "150000" }],
        },
      ],
    });
    expect(parsed.reference).toBe("216/4");
    expect(parsed.sections[0]?.lines).toHaveLength(2);
    expect(quoteContentSchema.parse({})).toEqual({
      rounding: "none",
      schedule: [],
      terms: [],
      materials: [],
      sections: [],
    });
    expect(createQuoteSchema.parse({ title: "  Interiors  " })).toEqual({ title: "Interiors" });
    expect(createQuoteSchema.parse({})).toEqual({});
  });

  it("takes numbers as plain text only: no signs, separators, exponents or extra decimals", () => {
    const ok = (over: Record<string, unknown>): boolean =>
      quoteLineSchema.safeParse({ ...line, ...over }).success;
    expect(ok({})).toBe(true);
    expect(ok({ width: "26.125" })).toBe(true);
    expect(ok({ width: null, height: null, quantity: "840" })).toBe(true);
    expect(ok({ rate: "1350.5" })).toBe(true);
    expect(ok({ discount: { kind: "percent", value: "7.5" } })).toBe(true);
    for (const bad of [
      { width: "26.1234" },
      { width: "-26" },
      { width: "2e3" },
      { rate: "1,350" },
      { rate: "₹1350" },
      { quantity: "ten" },
      { kind: "area" },
      { unit: "yards" },
      { measure: "W+H" },
      { description: " " },
      { serial: 1.5 },
      { discount: { kind: "half", value: "5" } },
      { catalogItemId: "not-a-uuid" },
      { price: "5" },
    ])
      expect(ok(bad), JSON.stringify(bad)).toBe(false);
  });

  it("keeps a quote's dates in order and its lists within bounds", () => {
    const ok = (content: unknown): boolean => quoteContentSchema.safeParse(content).success;
    expect(ok({ issueDate: "2026-10-01", validUntil: "2026-09-30" })).toBe(false);
    expect(ok({ issueDate: "2026-10-01", validUntil: "2026-10-01" })).toBe(true);
    expect(ok({ issueDate: "1 October" })).toBe(false);
    expect(ok({ rounding: "nearest" })).toBe(false);
    expect(ok({ schedule: [{ label: "x", percent: "100.00001" }] })).toBe(false);
    expect(ok({ sections: Array.from({ length: 61 }, () => ({ title: "S", lines: [] })) })).toBe(false);
    expect(ok({ sections: [{ title: "S", lines: Array.from({ length: 201 }, () => line) }] })).toBe(false);
    expect(ok({ sections: [{ title: "", lines: [] }] })).toBe(false);
    expect(ok({ total: "100" })).toBe(false); // totals are worked out, never sent
  });
});

describe("the life of a quote version", () => {
  it("moves only between known states, and only a draft can be changed", () => {
    for (const action of QUOTE_ACTIONS) {
      const move = QUOTE_TRANSITIONS[action];
      expect(QUOTE_STATUSES).toContain(move.to);
      for (const from of move.from) expect(QUOTE_STATUSES).toContain(from);
      expect(move.from).not.toContain(move.to);
    }
    expect(EDITABLE_QUOTE_STATUSES).toEqual(["draft"]);
    // Issued straight from draft, or after approval; never while it waits.
    expect(QUOTE_TRANSITIONS.issue.from).toEqual(["draft", "approved"]);
    expect(QUOTE_TRANSITIONS.approve.from).toEqual(["pending_approval"]);
    // Sending back leaves a draft, whether it was waiting or already approved.
    expect(QUOTE_TRANSITIONS.return).toEqual({ from: ["pending_approval", "approved"], to: "draft" });
    // Only what has gone out, and is not accepted, gets a new version.
    expect(REVISABLE_QUOTE_STATUSES).toEqual(["issued", "declined", "expired"]);
  });

  it("names the version a step is for, with an optional note", () => {
    expect(quoteStepSchema.parse({ version: 2, note: "  Too generous  " })).toEqual({
      version: 2,
      note: "Too generous",
    });
    expect(quoteStepSchema.safeParse({}).success).toBe(false);
    expect(quoteStepSchema.safeParse({ version: 0 }).success).toBe(false);
    expect(quoteStepSchema.safeParse({ version: 1, note: "x".repeat(1001) }).success).toBe(false);
    expect(quoteStepSchema.safeParse({ version: 1, extra: true }).success).toBe(false);
  });
});

describe("discount limits (P2-Q4)", () => {
  it("are 5% for whoever writes quotes, 15% for whoever approves, and none for the owner", () => {
    expect(DEFAULT_DISCOUNT_LIMITS).toEqual({ writer: "5", approver: "15" });
    const limits = DEFAULT_DISCOUNT_LIMITS;
    expect(discountLimitFor({ roleKey: "sales_executive", canApprove: false }, limits)).toBe("5");
    expect(discountLimitFor({ roleKey: "estimator", canApprove: false }, limits)).toBe("5");
    expect(discountLimitFor({ roleKey: "sales_manager", canApprove: true }, limits)).toBe("15");
    expect(discountLimitFor({ roleKey: "owner_admin", canApprove: true }, limits)).toBeNull();
    // A role the workspace made itself goes by what it may do.
    expect(discountLimitFor({ canApprove: true }, { writer: "2.5", approver: "12" })).toBe("12");
    // The roles the limits are written for do hold the permissions they assume.
    expect(DEFAULT_ROLE_PERMISSIONS.sales_manager).toContain("quotes.approve");
    expect(DEFAULT_ROLE_PERMISSIONS.sales_executive).not.toContain("quotes.approve");
  });

  it("compare percentages exactly, to the hundredth", () => {
    expect(withinDiscountLimit("5", "5")).toBe(true);
    expect(withinDiscountLimit("5.00", "5")).toBe(true);
    expect(withinDiscountLimit("5.01", "5")).toBe(false);
    expect(withinDiscountLimit("4.99", "5")).toBe(true);
    expect(withinDiscountLimit("0", "0")).toBe(true);
    expect(withinDiscountLimit("0.1", "0")).toBe(false);
    expect(withinDiscountLimit("14.5", "15")).toBe(true);
    expect(withinDiscountLimit("100", "15")).toBe(false);
    expect(withinDiscountLimit("99.99", null)).toBe(true);
    expect(() => withinDiscountLimit("ten", "15")).toThrow(/percentage/);
  });

  it("are stored as two percentages between 0 and 100", () => {
    expect(discountLimitsSchema.parse({ writer: " 7.5 ", approver: "100" })).toEqual({
      writer: "7.5",
      approver: "100",
    });
    for (const bad of [
      { writer: "5" },
      { writer: "101", approver: "15" },
      { writer: "5.123", approver: "15" },
      { writer: "-1", approver: "15" },
      { writer: "5", approver: "15", owner: "50" },
    ])
      expect(discountLimitsSchema.safeParse(bad).success).toBe(false);
  });
});
