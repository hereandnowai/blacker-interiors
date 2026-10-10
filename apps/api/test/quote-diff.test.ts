import { randomUUID } from "node:crypto";
import { quoteContentSchema } from "@designos/config";
import type { QuoteVersionRow } from "@designos/db";
import { describe, expect, it } from "vitest";
import { diffVersions } from "../src/quotes/quote-diff.js";
import { compute, taxContextFromProfile, toHeader, toStored, toView } from "../src/quotes/quote-model.js";

const KITCHEN = randomUUID();
const LIVING = randomUUID();
const LOFT = randomUUID();
const CIVIL = randomUUID();
const FOYER = randomUUID();

/** A version as the API shows it, worked out from typed content. Rows without a key get one, as in the database. */
function view(versionNo: number, typed: Record<string, unknown>) {
  const content = quoteContentSchema.parse(typed);
  const header = toHeader(content, taxContextFromProfile({ regime: "none" }, null));
  const sections = toStored(content, { currency: "INR", lengthUnit: "ft" });
  const version: QuoteVersionRow = {
    id: `v${String(versionNo)}`,
    quoteId: "q1",
    versionNo,
    status: "draft",
    currency: "INR",
    lengthUnit: "ft",
    areaUnit: "sqft",
    quantityPrecision: 2,
    totalMinor: 0,
    payableMinor: 0,
    warningCount: 0,
    updatedAt: new Date("2026-10-10T00:00:00Z"),
    submittedBy: null,
    submittedAt: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    issuedBy: null,
    issuedAt: null,
    closedBy: null,
    closedAt: null,
    closeNote: null,
    ...header,
    sections: sections.map((s, i) => ({
      ...s,
      id: `s${String(i)}`,
      lineage: s.lineage ?? randomUUID(),
      lines: s.lines.map((l, j) => ({
        ...l,
        id: `s${String(i)}l${String(j)}`,
        lineage: l.lineage ?? randomUUID(),
      })),
    })),
  };
  return toView(version, compute(version));
}

const loft = {
  description: "Loft",
  kind: "measured",
  width: "26",
  height: "2.75",
  unit: "sqft",
  rate: "950",
};
const foyer = {
  description: "Foyer",
  kind: "measured",
  width: "4.5",
  height: "9.5",
  unit: "sqft",
  rate: "1350",
};
const first = {
  validUntil: "2026-10-25",
  issueDate: "2026-10-10",
  schedule: [{ label: "Advance", percent: "100" }],
  terms: [{ heading: "Scope", items: ["As per design"] }],
  sections: [
    {
      title: "Kitchen",
      serial: 1,
      lineage: KITCHEN,
      lines: [
        { ...loft, lineage: LOFT },
        { description: "Civil works", kind: "lump_sum", amount: "150000", lineage: CIVIL },
      ],
    },
    { title: "Living", serial: 2, lineage: LIVING, lines: [{ ...foyer, lineage: FOYER }] },
  ],
};

describe("comparing two versions of a quote", () => {
  it("finds nothing between a version and its copy", () => {
    const diff = diffVersions(view(1, first), view(2, first));
    expect(diff.header).toEqual([]);
    expect(diff.sections.map((s) => s.change)).toEqual(["same", "same"]);
    expect(diff.sections.flatMap((s) => s.lines.map((l) => [l.change, l.fields]))).toEqual([
      ["same", []],
      ["same", []],
      ["same", []],
    ]);
    expect(diff).toMatchObject({ schedule: false, terms: false, materials: false });
    expect(diff.totals.payableMinor).toEqual({ before: 27563750, after: 27563750 });
  });

  it("tells a changed line from an added and a removed one, by the key each keeps", () => {
    const second = {
      ...first,
      validUntil: "2026-11-04",
      discount: { kind: "percent", value: "5" },
      schedule: [
        { label: "Advance", percent: "60" },
        { label: "Balance", percent: "40" },
      ],
      materials: [{ label: "Plywood", value: "BWP 710" }],
      sections: [
        {
          title: "Kitchen and dining",
          serial: 1,
          lineage: KITCHEN,
          lines: [
            // New first; the loft re-priced and renamed; civil works gone.
            {
              description: "Granite",
              kind: "measured",
              width: "35",
              height: "4.5",
              unit: "sqft",
              rate: "750",
            },
            { ...loft, description: "Loft, tall", rate: "1000", lineage: LOFT },
          ],
        },
        { title: "Living", serial: 2, lineage: LIVING, lines: [{ ...foyer, lineage: FOYER }] },
        {
          title: "Bedroom",
          serial: 3,
          lines: [
            {
              description: "Wardrobe",
              kind: "measured",
              width: "10",
              height: "8",
              unit: "sqft",
              rate: "1500",
            },
          ],
        },
      ],
    };
    const diff = diffVersions(view(1, first), view(2, second));
    expect(diff.header).toEqual([
      { field: "validUntil", before: "2026-10-25", after: "2026-11-04" },
      { field: "discount", before: null, after: "5%" },
    ]);
    expect(diff.sections.map((s) => [s.change, s.title.before, s.title.after])).toEqual([
      ["changed", "Kitchen", "Kitchen and dining"],
      ["same", "Living", "Living"],
      ["added", null, "Bedroom"],
    ]);
    const kitchen = diff.sections[0];
    expect(kitchen?.subtotalMinor).toEqual({ before: 21792500, after: 18962500 });
    expect(
      kitchen?.lines.map((l) => [l.change, l.description.before, l.description.after, l.fields]),
    ).toEqual([
      ["added", null, "Granite", []],
      ["changed", "Loft", "Loft, tall", ["description", "rate"]],
      ["removed", "Civil works", null, []],
    ]);
    expect(kitchen?.lines[1]).toMatchObject({
      quantity: { before: "71.5", after: "71.5" },
      rate: { before: "950.00", after: "1000.00" },
      amountMinor: { before: 6792500, after: 7150000 },
    });
    expect(kitchen?.lines[2]?.amountMinor).toEqual({ before: 15000000, after: null });
    expect(diff.sections[2]?.lines.map((l) => l.change)).toEqual(["added"]);
    expect(diff.totals.grossMinor).toEqual({ before: 27563750, after: 36733750 });
    expect(diff.totals.discountMinor.before).toBe(0);
    expect(diff.totals.discountMinor.after).toBeGreaterThan(0);
    expect(diff).toMatchObject({ schedule: true, terms: false, materials: true });
  });

  it("shows a room that is gone, and a line moved to another room as removed there and added here", () => {
    const second = {
      ...first,
      sections: [
        {
          title: "Kitchen",
          serial: 1,
          lineage: KITCHEN,
          lines: [
            { ...loft, lineage: LOFT },
            { ...foyer, lineage: FOYER },
          ],
        },
      ],
    };
    const diff = diffVersions(view(1, first), view(2, second));
    expect(diff.sections.map((s) => [s.change, s.title.before, s.title.after])).toEqual([
      ["changed", "Kitchen", "Kitchen"],
      ["removed", "Living", null],
    ]);
    expect(
      diff.sections[0]?.lines.map((l) => [l.change, l.description.after ?? l.description.before]),
    ).toEqual([
      ["same", "Loft"],
      ["added", "Foyer"],
      ["removed", "Civil works"],
    ]);
    expect(diff.sections[1]?.lines.map((l) => l.change)).toEqual(["removed"]);
  });

  it("gives a key used twice to the first row only", () => {
    const twice = toStored(
      quoteContentSchema.parse({
        sections: [
          {
            title: "Kitchen",
            lineage: KITCHEN,
            lines: [
              { ...loft, lineage: LOFT },
              { ...loft, lineage: LOFT },
            ],
          },
        ],
      }),
      { currency: "INR", lengthUnit: "ft" },
    );
    expect(twice[0]?.lines.map((l) => l.lineage)).toEqual([LOFT, null]);
  });
});
