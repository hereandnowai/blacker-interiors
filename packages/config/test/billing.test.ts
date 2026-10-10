import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BILLING_DOCUMENTS,
  cancelContractSchema,
  CONTRACT_ACTIONS,
  CONTRACT_STATUSES,
  CONTRACT_TRANSITIONS,
  contractValueSchema,
  DEFAULT_ROLE_PERMISSIONS,
  signContractSchema,
  updateContractSchema,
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

describe("contracts", () => {
  it("have the states the table allows", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../db/migrations/0027_contracts.sql", import.meta.url)),
      "utf8",
    );
    const match = /status IN\s*\(([^)]*)\)/.exec(sql);
    expect((match?.[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""))).toEqual([
      ...CONTRACT_STATUSES,
    ]);
  });

  it("go out, are signed with or without having gone out, and are cancelled only before signing", () => {
    expect(CONTRACT_TRANSITIONS.send).toEqual({ from: ["draft"], to: "sent" });
    expect(CONTRACT_TRANSITIONS.sign).toEqual({ from: ["draft", "sent"], to: "signed" });
    expect(CONTRACT_TRANSITIONS.cancel.from).not.toContain("signed");
    for (const action of CONTRACT_ACTIONS)
      expect(CONTRACT_STATUSES).toContain(CONTRACT_TRANSITIONS[action].to);
  });

  it("are prepared by those who write quotes and sent by those who approve them (P4-Q8)", () => {
    for (const [role, permissions] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      const has = (p: string): boolean => (permissions as readonly string[]).includes(p);
      expect(has("contracts.read"), role).toBe(has("quotes.read"));
      expect(has("contracts.write"), role).toBe(has("quotes.write"));
      expect(has("contracts.approve"), role).toBe(has("quotes.approve"));
    }
  });

  it("keep a value in whole minor units, and take only what a person may change", () => {
    const value = {
      groups: [
        { rate: "18", taxableMinor: 100000, components: [{ name: "IGST", rate: "18", amountMinor: 18000 }] },
      ],
      taxableMinor: 100000,
      taxMinor: 18000,
      roundingMinor: 0,
      totalMinor: 118000,
    };
    expect(contractValueSchema.safeParse(value).success).toBe(true);
    expect(contractValueSchema.safeParse({ ...value, totalMinor: 118000.5 }).success).toBe(false);
    expect(contractValueSchema.safeParse({ ...value, groups: [] }).success).toBe(false);
    expect(
      contractValueSchema.safeParse({
        ...value,
        groups: [{ ...value.groups[0], rate: null, components: [] }],
      }).success,
    ).toBe(true);

    expect(updateContractSchema.parse({ title: "  Interiors  ", retentionPercent: "7.5" })).toEqual({
      title: "Interiors",
      retentionPercent: "7.5",
    });
    for (const bad of ["101", "-1", "5.125", "five"])
      expect(updateContractSchema.safeParse({ retentionPercent: bad }).success, bad).toBe(false);
    expect(updateContractSchema.safeParse({ status: "signed" }).success).toBe(false);
    expect(signContractSchema.safeParse({ signedByName: " " }).success).toBe(false);
    expect(
      signContractSchema.safeParse({ signedByName: "Sangeetha R", signedOn: "2026-10-09" }).success,
    ).toBe(true);
    expect(signContractSchema.safeParse({ signedByName: "Sangeetha R", signedOn: "9/10/2026" }).success).toBe(
      false,
    );
    expect(cancelContractSchema.safeParse({ reason: "" }).success).toBe(false);
  });
});
