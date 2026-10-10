import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createQuoteSchema,
  DEFAULT_ROLE_PERMISSIONS,
  EDITABLE_QUOTE_STATUSES,
  formatQuoteNumber,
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
