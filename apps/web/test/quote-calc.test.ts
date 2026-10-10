import { describe, expect, it } from "vitest";
import {
  draftFromVersion,
  draftToContent,
  draftToInput,
  emptyLine,
  lineFromItem,
  mergeTemplate,
  previewDraft,
  withKind,
  type CatalogueChoice,
  type Draft,
  type DraftLine,
  type QuoteFrame,
} from "../src/lib/quote-calc";

const FRAME: QuoteFrame = {
  currency: "INR",
  lengthUnit: "ft",
  areaUnit: "sqft",
  quantityPrecision: 2,
  taxContext: {
    regime: "in-gst",
    pricesIncludeTax: false,
    defaultRate: "18",
    supplierState: "TN",
    placeOfSupply: "TN",
  },
  keywords: ["chimney"],
};

const line = (over: Partial<DraftLine>): DraftLine => ({
  ...emptyLine("k"),
  description: "Wardrobe",
  ...over,
});

const draft = (over: Partial<Draft> = {}): Draft => ({
  title: "Interior works",
  reference: "",
  planReference: "",
  issueDate: "2026-10-10",
  validUntil: "",
  placeOfSupply: "",
  rounding: "unit",
  notes: "",
  discount: { kind: "", value: "" },
  schedule: [],
  terms: [],
  materials: [],
  sections: [
    {
      key: "s1",
      lineage: "",
      title: "Bedroom",
      serial: "1",
      discount: { kind: "", value: "" },
      lines: [line({ width: "10", height: "8", unit: "sqft", rate: "1350" })],
    },
  ],
  ...over,
});

const minor = (m: { minor: bigint }): number => Number(m.minor);
const bedroom = (): Draft["sections"][number] => {
  const [first] = draft().sections;
  if (!first) throw new Error("the draft has a section");
  return first;
};

describe("the quote editor's preview", () => {
  it("works a measured line out as the server does: measurements in millimetres, tax on top", () => {
    const input = draftToInput(draft(), FRAME);
    expect(input.lengthUnit).toBe("mm");
    expect(input.formulaLengthUnit).toBe("ft");
    expect(input.sections[0]?.lines[0]).toMatchObject({ id: "0:0", width: "3048.000", height: "2438.400" });

    const preview = previewDraft(draft(), FRAME);
    if (!preview.ok) throw new Error(preview.problem);
    const worked = preview.result.sections[0]?.lines[0];
    expect(worked?.measuredQuantity).toBe("80");
    expect(minor(preview.result.total)).toBe(108_000_00);
    expect(preview.result.tax?.groups[0]?.components.map((c) => [c.name, minor(c.amount)])).toEqual([
      ["CGST", 9_720_00],
      ["SGST", 9_720_00],
    ]);
    expect(minor(preview.result.payableRounded)).toBe(127_440_00);
    expect(preview.warnings).toEqual([]);
  });

  it("charges IGST when the work is supplied in another state", () => {
    const preview = previewDraft(draft({ placeOfSupply: "KA" }), FRAME);
    if (!preview.ok) throw new Error(preview.problem);
    expect(preview.result.tax?.groups[0]?.components.map((c) => c.name)).toEqual(["IGST"]);
  });

  it("splits the payment schedule over the milestones that are filled in", () => {
    const preview = previewDraft(
      draft({
        schedule: [
          { key: "a", label: "Advance", percent: "60" },
          { key: "b", label: "", percent: "" },
          { key: "c", label: "On dispatch", percent: "30" },
          { key: "d", label: "On completion", percent: "10" },
        ],
      }),
      FRAME,
    );
    if (!preview.ok) throw new Error(preview.problem);
    expect(preview.result.schedule.map((m) => minor(m.amount))).toEqual([76_464_00, 38_232_00, 12_744_00]);
  });

  it("carries an unfinished line at nothing and says what it lacks, as the server does for a draft", () => {
    const sections = [
      ...draft().sections,
      {
        key: "s2",
        lineage: "",
        title: "Kitchen",
        serial: "2",
        discount: { kind: "" as const, value: "" },
        lines: [line({ width: "10", height: "8" }), line({ kind: "count", quantity: "", rate: "500" })],
      },
    ];
    const preview = previewDraft(draft({ sections }), FRAME);
    if (!preview.ok) throw new Error(preview.problem);
    expect(preview.result.sections[1]?.lines.map((l) => l.missing)).toEqual(["rate", "quantity"]);
    expect(minor(preview.result.total)).toBe(108_000_00); // the bedroom alone
    expect(preview.warnings).toEqual([
      { code: "incomplete_line", at: { section: 1, line: 0 }, missing: "rate" },
      { code: "incomplete_line", at: { section: 1, line: 1 }, missing: "quantity" },
    ]);
  });

  it("says which line is typed wrongly, counted from zero", () => {
    const typed = [{ ...bedroom(), lines: [line({ width: "ten", height: "8", rate: "1350" })] }];
    expect(previewDraft(draft({ sections: typed }), FRAME)).toMatchObject({
      ok: false,
      problem: "invalid_number",
      section: 0,
      line: 0,
    });
  });

  it("places a problem with the schedule or a section discount where it is", () => {
    expect(previewDraft(draft({ schedule: [{ key: "a", label: "Advance", percent: "60" }] }), FRAME)).toEqual(
      { ok: false, problem: "invalid_schedule", section: null, line: null },
    );
    const sections = [{ ...bedroom(), discount: { kind: "percent" as const, value: "120" } }];
    expect(previewDraft(draft({ sections }), FRAME)).toMatchObject({ ok: false, section: 0, line: null });
  });

  it("lists what to check, with the place of each warning", () => {
    const sections = [
      {
        ...bedroom(),
        lines: [
          line({ width: "10", height: "8", quantity: "90", unit: "sqft", rate: "1350" }),
          line({ description: "Chimney", kind: "count", quantity: "1", unit: "no", rate: "18000" }),
        ],
      },
    ];
    const preview = previewDraft(
      draft({
        sections,
        reference: "216/4",
        planReference: "217/4",
        terms: [
          { key: "t", heading: "Scope", items: "Chimney and hob are not included\nPayment by transfer" },
        ],
      }),
      FRAME,
    );
    if (!preview.ok) throw new Error(preview.problem);
    expect(preview.warnings).toEqual(
      expect.arrayContaining([
        { code: "area_mismatch", at: { section: 0, line: 0 }, measured: "80", stated: "90" },
        { code: "term_conflict", at: { section: 0, line: 1 }, term: "Chimney and hob are not included" },
        { code: "reference_mismatch", at: null, quote: "216/4", plan: "217/4" },
      ]),
    );
  });
});

describe("a draft and what is saved", () => {
  it("sends what was typed, with empty fields as nothing and terms one per line", () => {
    const content = draftToContent(
      draft({
        title: "  ",
        discount: { kind: "percent", value: " 5 " },
        terms: [
          { key: "t", heading: " Scope ", items: "One\n\n  Two  \n" },
          { key: "u", heading: "", items: "" },
        ],
        materials: [
          { key: "m", label: "Plywood", value: "BWP 710" },
          { key: "n", label: "", value: "" },
        ],
        schedule: [{ key: "a", label: "Advance", percent: "100" }],
      }),
    );
    expect(content).toMatchObject({
      title: null,
      rounding: "unit",
      discount: { kind: "percent", value: "5" },
      terms: [{ heading: "Scope", items: ["One", "Two"] }],
      materials: [{ label: "Plywood", value: "BWP 710" }],
      schedule: [{ label: "Advance", percent: "100" }],
    });
    const sections = content.sections as { serial: number | null; lines: Record<string, unknown>[] }[];
    expect(sections[0]?.serial).toBe(1);
    expect(sections[0]?.lines[0]).toEqual({
      description: "Wardrobe",
      kind: "measured",
      serial: null,
      width: "10",
      height: "8",
      depth: null,
      measure: null,
      quantity: null,
      unit: "sqft",
      rate: "1350",
      amount: null,
      formula: null,
      discount: null,
      taxCode: null,
      catalogItemId: null,
      lineage: null,
    });
  });

  it("opens a saved version as it was typed", () => {
    const opened = draftFromVersion("Interior works", {
      reference: "216/4",
      planReference: null,
      issueDate: "2026-10-10",
      validUntil: null,
      placeOfSupply: null,
      rounding: "unit",
      notes: null,
      discount: { kind: "amount", value: "500" },
      schedule: [{ label: "Advance", percent: "100" }],
      terms: [{ heading: "Scope", items: ["One", "Two"] }],
      materials: [{ label: "Plywood", value: "BWP 710" }],
      sections: [
        {
          id: "sec",
          lineage: "5b1d6f0e-2f6a-4c3b-9d57-0a1b2c3d4e5f",
          serial: 1,
          title: "Bedroom",
          discount: null,
          lines: [
            {
              id: "lin",
              lineage: "6c2e7a1f-3a7b-4d4c-8e68-1b2c3d4e5f60",
              serial: 2,
              description: "Wardrobe",
              kind: "measured",
              width: "10",
              height: "8",
              depth: null,
              measure: null,
              statedQuantity: null,
              unit: "sqft",
              rate: "1350.00",
              lumpSum: null,
              formula: null,
              discount: null,
              taxCode: "9403",
              catalogItemId: null,
            },
            {
              id: "lum",
              lineage: "7d3f8b20-4b8c-4e5d-9f79-2c3d4e5f6071",
              serial: null,
              description: "Transport",
              kind: "lump_sum",
              width: null,
              height: null,
              depth: null,
              measure: null,
              statedQuantity: null,
              unit: null,
              rate: null,
              lumpSum: "2500.50",
              formula: null,
              discount: null,
              taxCode: null,
              catalogItemId: null,
            },
          ],
        },
      ],
    });
    expect(opened.discount).toEqual({ kind: "amount", value: "500" });
    expect(opened.terms[0]?.items).toBe("One\nTwo");
    expect(opened.sections[0]?.lines[0]).toMatchObject({
      key: "lin",
      serial: "2",
      rate: "1350",
      taxCode: "9403",
    });
    expect(opened.sections[0]?.lines[1]).toMatchObject({ kind: "lump_sum", amount: "2500.50", rate: "" });
    // Saving it again sends the same thing back, with the keys that let versions be compared.
    expect(draftToContent(opened)).toMatchObject({
      title: "Interior works",
      reference: "216/4",
      sections: [
        {
          title: "Bedroom",
          serial: 1,
          lineage: "5b1d6f0e-2f6a-4c3b-9d57-0a1b2c3d4e5f",
          lines: [
            { rate: "1350", lineage: "6c2e7a1f-3a7b-4d4c-8e68-1b2c3d4e5f60" },
            { amount: "2500.50", lineage: "7d3f8b20-4b8c-4e5d-9f79-2c3d4e5f6071" },
          ],
        },
      ],
    });
  });

  it("starts a line from a catalogue item the way the item is priced", () => {
    const item = (over: Partial<CatalogueChoice>): CatalogueChoice => ({
      id: "5f0c2c5e-8f1e-4d57-9a55-2f1f3c1b7a10",
      code: "WR",
      name: "Wardrobe",
      pricing: "area",
      unit: "sqft",
      measure: "W*H",
      formula: null,
      taxCode: "9403",
      rate: "1350",
      ...over,
    });
    expect(lineFromItem("n", item({}))).toMatchObject({
      description: "Wardrobe",
      kind: "measured",
      measure: "W*H",
      unit: "sqft",
      rate: "1350",
      taxCode: "9403",
      catalogItemId: "5f0c2c5e-8f1e-4d57-9a55-2f1f3c1b7a10",
    });
    expect(lineFromItem("n", item({ pricing: "unit", unit: "no", measure: null }))).toMatchObject({
      kind: "count",
      quantity: "1",
      rate: "1350",
    });
    expect(lineFromItem("n", item({ pricing: "lump_sum", unit: "ls", rate: "5000" }))).toMatchObject({
      kind: "lump_sum",
      amount: "5000",
      rate: "",
    });
    expect(
      lineFromItem("n", item({ pricing: "formula", formula: "W * H * rate", rate: null })),
    ).toMatchObject({ kind: "formula", formula: "W * H * rate", rate: "" });
    expect(lineFromItem("n", item({ pricing: "running_length", unit: "rft" })).kind).toBe("running_length");
  });

  it("empties what a line's new kind has no use for", () => {
    const full = line({
      width: "10",
      height: "8",
      depth: "2",
      measure: "W*H",
      quantity: "3",
      unit: "sqft",
      rate: "100",
      formula: "W * H",
    });
    expect(withKind(full, "count")).toMatchObject({
      width: "",
      height: "",
      measure: "",
      quantity: "3",
      rate: "100",
    });
    expect(withKind(full, "running_length")).toMatchObject({ width: "10", height: "", depth: "" });
    expect(withKind(full, "lump_sum")).toMatchObject({
      width: "",
      quantity: "",
      unit: "",
      rate: "",
      formula: "",
    });
    expect(withKind(full, "formula")).toMatchObject({
      width: "10",
      depth: "2",
      measure: "",
      formula: "W * H",
    });
  });
});

describe("adding a template to a draft", () => {
  const template = {
    sections: [
      {
        title: "Kitchen",
        serial: 1,
        lines: [
          { description: "Loft", kind: "measured" as const, unit: "sqft", rate: "950" },
          { description: "Civil works", kind: "lump_sum" as const, amount: "150000", rate: "1" },
          {
            description: "Curtain rods",
            kind: "count" as const,
            quantity: "7",
            unit: "no",
            rate: "1100",
            serial: 8,
          },
        ],
      },
    ],
    schedule: [
      { label: "Main advance", percent: "60" },
      { label: "Balance", percent: "40" },
    ],
    terms: [{ heading: "Taxes", items: ["GST extra", "As applicable"] }],
    materials: [{ label: "Hinge", value: "EBCO" }],
  };
  const keys = () => {
    let n = 0;
    return () => `t${String(++n)}`;
  };

  it("puts its rooms after the ones already there, as lines that wait for their measurements", () => {
    const merged = mergeTemplate(draft(), template, keys());
    expect(merged.sections.map((s) => s.title)).toEqual(["Bedroom", "Kitchen"]);
    const kitchen = merged.sections[1];
    expect(kitchen).toMatchObject({ lineage: "", serial: "1", discount: { kind: "", value: "" } });
    expect(kitchen?.lines).toMatchObject([
      {
        description: "Loft",
        kind: "measured",
        width: "",
        unit: "sqft",
        rate: "950",
        amount: "",
        lineage: "",
      },
      { description: "Civil works", kind: "lump_sum", rate: "", amount: "150000" },
      { description: "Curtain rods", kind: "count", quantity: "7", rate: "1100", serial: "8" },
    ]);
    // Every new row has a key of its own.
    const all = [kitchen?.key, ...(kitchen?.lines.map((l) => l.key) ?? [])];
    expect(new Set(all).size).toBe(4);
    // The preview carries the unfinished line and works the rest out.
    const preview = previewDraft(merged, FRAME);
    if (!preview.ok) throw new Error(preview.problem);
    expect(preview.warnings).toContainEqual({
      code: "incomplete_line",
      at: { section: 1, line: 0 },
      missing: "measurements",
    });
    expect(minor(preview.result.total)).toBe(108_000_00 + 150_000_00 + 7_700_00);
  });

  it("takes its schedule, terms and materials only where the draft has none", () => {
    const empty = mergeTemplate(draft(), template, keys());
    expect(empty.schedule.map((m) => [m.label, m.percent])).toEqual([
      ["Main advance", "60"],
      ["Balance", "40"],
    ]);
    expect(empty.terms).toMatchObject([{ heading: "Taxes", items: "GST extra\nAs applicable" }]);
    expect(empty.materials).toMatchObject([{ label: "Hinge", value: "EBCO" }]);

    const own = draft({
      schedule: [{ key: "a", label: "All at once", percent: "100" }],
      terms: [{ key: "b", heading: "Mine", items: "As agreed" }],
      materials: [{ key: "c", label: "Ply", value: "BWP" }],
    });
    const kept = mergeTemplate(own, template, keys());
    expect(kept.schedule).toEqual(own.schedule);
    expect(kept.terms).toEqual(own.terms);
    expect(kept.materials).toEqual(own.materials);
    expect(kept.sections).toHaveLength(2);
  });
});
