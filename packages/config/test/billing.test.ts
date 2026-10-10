import { describe, expect, it } from "vitest";
import {
  BILLING_DOCUMENTS,
  DEFAULT_DOCUMENT_PREFIX,
  financialYearOf,
  financialYearStartFor,
  formatContractNumber,
  formatDocumentNumber,
} from "../src/index.js";

describe("financial years", () => {
  it("run from April in India and with the calendar elsewhere", () => {
    expect(financialYearStartFor("IN")).toBe(4);
    expect(financialYearStartFor(" in ")).toBe(4);
    expect(financialYearStartFor("AE")).toBe(1);
    expect(financialYearOf("2026-10-10", 4)).toBe("26-27");
    expect(financialYearOf("2026-04-01", 4)).toBe("26-27");
    expect(financialYearOf("2026-03-31", 4)).toBe("25-26");
    expect(financialYearOf("2100-01-15", 4)).toBe("99-00");
    expect(financialYearOf("2026-10-10", 1)).toBe("2026");
    expect(financialYearOf("2026-06-30", 7)).toBe("25-26");
    expect(financialYearOf("2026-07-01", 7)).toBe("26-27");
    expect(() => financialYearOf("10/10/2026", 4)).toThrow(/date/);
    expect(() => financialYearOf("2026-10-10", 13)).toThrow(/month/);
  });
});

describe("document numbers", () => {
  it("are prefix, financial year and a counted number, within India's 16 characters", () => {
    expect(formatDocumentNumber("INV", "26-27", 1)).toBe("INV/26-27/0001");
    expect(formatDocumentNumber("CN", "2026", 12345)).toBe("CN/2026/12345");
    expect(formatDocumentNumber("INV", "26-27", 99999)).toBe("INV/26-27/99999");
    for (const kind of BILLING_DOCUMENTS)
      expect(formatDocumentNumber(DEFAULT_DOCUMENT_PREFIX[kind], "26-27", 9999).length).toBeLessThanOrEqual(
        16,
      );
    // Too long is refused, not cut: a number that changed shape would no longer be consecutive.
    expect(() => formatDocumentNumber("INVOIC", "26-27", 123456)).toThrow(/longer than 16/);
    expect(() => formatDocumentNumber("IN/V", "26-27", 1)).toThrow(/prefix/);
    expect(() => formatDocumentNumber("INV", "2026-27", 1)).toThrow(/financial year/);
    expect(() => formatDocumentNumber("INV", "26-27", 0)).toThrow(/counts from 1/);
  });

  it("number contracts like quotes", () => {
    expect(formatContractNumber("C", 2026, 7)).toBe("C-2026-0007");
    expect(() => formatContractNumber("C-", 2026, 7)).toThrow(/prefix/);
  });
});
