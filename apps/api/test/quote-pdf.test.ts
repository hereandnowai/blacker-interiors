import { EMPTY_LETTERHEAD } from "@designos/config";
import { describe, expect, it } from "vitest";
import type { QuoteVersionView } from "../src/quotes/quote-model.js";
import { documentInput, hashInput, pdfFileName } from "../src/quotes/quote-pdf.js";

const version = (over: Record<string, unknown> = {}): QuoteVersionView =>
  ({
    versionId: "v",
    versionNo: 2,
    status: "issued",
    currency: "INR",
    lengthUnit: "ft",
    areaUnit: "sqft",
    issueDate: "2026-10-01",
    validUntil: "2026-10-16",
    reference: "216/4",
    planReference: "213/4",
    notes: null,
    rounding: "unit",
    quantityPrecision: 2,
    taxContext: {},
    discount: null,
    placeOfSupply: null,
    schedule: [{ label: "Advance", percent: "100", amountMinor: 7925000 }],
    terms: [{ heading: "Taxes", items: ["GST extra"] }],
    materials: [{ label: "Ply", value: "BWP" }],
    sections: [
      {
        id: "s",
        lineage: "sl",
        serial: 1,
        title: "Kitchen",
        discount: null,
        discountMinor: 0,
        subtotalMinor: 6792500,
        lines: [
          {
            id: "l",
            lineage: "ll",
            serial: null,
            description: "Loft",
            kind: "measured",
            width: "26",
            height: "2.75",
            depth: "2",
            measure: null,
            statedQuantity: null,
            unit: "sqft",
            rate: "950.00",
            lumpSum: null,
            formula: null,
            discount: null,
            taxCode: null,
            catalogItemId: "11111111-1111-4111-8111-111111111111",
            measuredQuantity: "71.5",
            quantity: "71.5",
            grossMinor: 6792500,
            discountMinor: 0,
            amountMinor: 6792500,
            taxRate: "18",
            missing: null,
          },
        ],
      },
    ],
    totals: {
      grossMinor: 6792500,
      discountMinor: 0,
      discountPercent: "0",
      totalMinor: 6792500,
      roundedMinor: 6792500,
      roundingDifferenceMinor: 0,
      payableMinor: 8015150,
      payableRoundedMinor: 8015200,
      payableRoundingDifferenceMinor: 50,
    },
    tax: {
      regime: "in-gst",
      beta: false,
      pricesIncludeTax: false,
      taxableMinor: 6792500,
      taxMinor: 1222650,
      groups: [
        {
          rate: "18",
          taxableMinor: 6792500,
          taxMinor: 1222650,
          components: [
            { name: "CGST", rate: "9", amountMinor: 611325 },
            { name: "SGST", rate: "9", amountMinor: 611325 },
          ],
        },
      ],
    },
    warnings: [{ code: "reference_mismatch", at: null }],
    ...over,
  }) as unknown as QuoteVersionView;

const base = {
  locale: "en" as const,
  workspaceName: "Blacker Interiors",
  letterhead: { ...EMPTY_LETTERHEAD, signatoryName: "K. Kulasekaran" },
  logo: {
    key: "tenants/t/letterhead/logo-abc.png",
    sha256: "a".repeat(64),
    contentType: "image/png" as const,
    bytes: 9,
  },
  client: { name: "Mrs. Sangeetha" },
  property: {
    addressLine1: "216/4, Golden opulence",
    addressLine2: null,
    locality: "Anna Nagar",
    city: "Chennai",
    postalCode: "600040",
  },
  number: "Q-2026-0007",
  title: "Revised estimate",
  amountInWords: "Eighty thousand one hundred and fifty-two rupees only",
};

describe("what goes into a quote's PDF", () => {
  it("is the worked-out figures, the letterhead and who it is for, and nothing that is only for staff", () => {
    const { document, logo } = documentInput({ ...base, version: version() });
    expect(logo).toEqual({
      key: "tenants/t/letterhead/logo-abc.png",
      sha256: "a".repeat(64),
      contentType: "image/png",
    });
    expect(document).toMatchObject({
      locale: "en",
      number: "Q-2026-0007",
      title: "Revised estimate",
      versionNo: 2,
      final: true,
      currency: "INR",
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      reference: "216/4",
      to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Anna Nagar, Chennai 600040"] },
      letterhead: { name: "Blacker Interiors", logo: null, signatoryName: "K. Kulasekaran", address: null },
      amountInWords: "Eighty thousand one hundred and fifty-two rupees only",
    });
    expect(document.sections[0]?.lines[0]).toEqual({
      serial: null,
      description: "Loft",
      kind: "measured",
      width: "26",
      height: "2.75",
      depth: "2",
      quantity: "71.5",
      unit: "sqft",
      rate: "950.00",
      amountMinor: 6792500,
    });
    expect(document.tax?.groups[0]?.components).toHaveLength(2);
    // Warnings, the floor plan's reference, tax codes and catalogue links stay in the app.
    const text = JSON.stringify(document);
    for (const internal of ["warnings", "213/4", "catalogItemId", "taxRate", "lineage"])
      expect(text).not.toContain(internal);
  });

  it("marks a version that has not gone out as a draft, and copes without a property or tax", () => {
    for (const status of ["draft", "pending_approval", "approved"])
      expect(documentInput({ ...base, version: version({ status }) }).document.final).toBe(false);
    for (const status of ["issued", "accepted", "declined", "expired", "superseded"])
      expect(documentInput({ ...base, version: version({ status }) }).document.final).toBe(true);
    const bare = documentInput({ ...base, property: null, logo: null, version: version({ tax: null }) });
    expect(bare.document.to.lines).toEqual([]);
    expect(bare.document.tax).toBeNull();
    expect(bare.logo).toBeNull();
  });

  it("has the same hash for the same content whatever the order of its keys, and another for any change", () => {
    const one = documentInput({ ...base, version: version() });
    const again = documentInput({ ...base, version: version() });
    expect(hashInput(one)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInput(again)).toBe(hashInput(one));
    const shuffled = {
      logo: one.logo,
      document: Object.fromEntries(Object.entries(one.document).reverse()),
    } as typeof one;
    expect(hashInput(shuffled)).toBe(hashInput(one));
    expect(hashInput(documentInput({ ...base, locale: "ar", version: version() }))).not.toBe(hashInput(one));
    expect(hashInput(documentInput({ ...base, version: version({ notes: "x" }) }))).not.toBe(hashInput(one));
    expect(
      hashInput(
        documentInput({ ...base, logo: { ...base.logo, sha256: "b".repeat(64) }, version: version() }),
      ),
    ).not.toBe(hashInput(one));
  });

  it("names the file after the quote, its version and the language, in plain characters", () => {
    expect(pdfFileName("Q-2026-0007", 2, "en")).toBe("Q-2026-0007-v2-en.pdf");
    expect(pdfFileName('BI/2026 "7"', 1, "ar")).toBe("BI-2026-7-v1-ar.pdf");
    expect(pdfFileName("///", 1, "ta")).toBe("quote-v1-ta.pdf");
  });
});
