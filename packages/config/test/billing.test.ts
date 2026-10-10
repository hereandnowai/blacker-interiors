import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ageing,
  BILLING_DOCUMENTS,
  daysBetween,
  billingSettingsFrom,
  billingSettingsSchema,
  DEFAULT_BILLING_SETTINGS,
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
  exportRangeSchema,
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

describe("billing settings", () => {
  const full = {
    taxNumber: "33aabcu9603r1zm",
    serviceCode: "995473",
    upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
    bank: {
      accountName: "Blacker Interiors",
      accountNumber: "0123 4567 8901",
      bankName: "State Bank of India",
      branch: null,
      code: "sbin0001234",
    },
    prefixes: { tax_invoice: "INV", proforma: "PI", receipt: "RCT", credit_note: "CN" },
    contractPrefix: "C",
    dueDays: 7,
    financialYearStartMonth: null,
    ledgers: { sales: "Sales", cgst: "CGST", sgst: "SGST", igst: "IGST", vat: "VAT", rounding: "Round Off" },
  };

  it("start empty, with the usual prefixes and a week to pay", () => {
    expect(billingSettingsSchema.parse(DEFAULT_BILLING_SETTINGS)).toEqual(DEFAULT_BILLING_SETTINGS);
    expect(DEFAULT_BILLING_SETTINGS).toMatchObject({ taxNumber: null, upi: null, bank: null, dueDays: 7 });
    expect(DEFAULT_BILLING_SETTINGS.prefixes.tax_invoice).toBe("INV");
  });

  it("take a tax number and a bank code in capitals, and refuse what cannot be one", () => {
    const parsed = billingSettingsSchema.parse(full);
    expect(parsed.taxNumber).toBe("33AABCU9603R1ZM");
    expect(parsed.bank?.code).toBe("SBIN0001234");
    for (const bad of [
      { taxNumber: "33-AABCU" },
      { serviceCode: "99" },
      { upi: { address: "not a upi id", payeeName: "x" } },
      { upi: { address: "blacker@okbank", payeeName: " " } },
      { bank: { ...full.bank, accountNumber: "12" } },
      { prefixes: { ...full.prefixes, tax_invoice: "INVOICE-" } },
      { contractPrefix: "" },
      { dueDays: -1 },
      { dueDays: 1.5 },
      { financialYearStartMonth: 13 },
      { extra: true },
    ])
      expect(billingSettingsSchema.safeParse({ ...full, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });

  it("read what is kept, with defaults where nothing or something that no longer fits is kept", () => {
    expect(billingSettingsFrom(undefined)).toEqual(DEFAULT_BILLING_SETTINGS);
    expect(billingSettingsFrom("billing")).toEqual(DEFAULT_BILLING_SETTINGS);
    expect(billingSettingsFrom(full).taxNumber).toBe("33AABCU9603R1ZM");
    // Kept before a field existed: what is there is taken, the rest is the default.
    expect(billingSettingsFrom({ dueDays: 15, serviceCode: "9954" })).toEqual({
      ...DEFAULT_BILLING_SETTINGS,
      dueDays: 15,
      serviceCode: "9954",
    });
    expect(billingSettingsFrom({ dueDays: "soon" })).toEqual(DEFAULT_BILLING_SETTINGS);
  });
});

describe("how long an invoice has been due", () => {
  it("is counted in whole days of the calendar, across months, years and leap days", () => {
    expect(daysBetween("2026-10-10", "2026-10-10")).toBe(0);
    expect(daysBetween("2026-10-10", "2026-10-17")).toBe(7);
    expect(daysBetween("2026-12-25", "2027-01-05")).toBe(11);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-10-17", "2026-10-10")).toBe(-7);
    expect(() => daysBetween("10/10/2026", "2026-10-17")).toThrow(/date/);
  });

  it("puts an invoice in the band of its days overdue; one that is not due yet is in none", () => {
    expect(ageing("2026-10-17", "2026-10-10")).toEqual({ daysOverdue: 0, bucket: "not_due" });
    expect(ageing("2026-10-10", "2026-10-10")).toEqual({ daysOverdue: 0, bucket: "not_due" });
    expect(ageing(null, "2026-10-10")).toEqual({ daysOverdue: 0, bucket: "not_due" });
    expect(ageing("2026-10-09", "2026-10-10")).toEqual({ daysOverdue: 1, bucket: "d1_30" });
    expect(ageing("2026-09-10", "2026-10-10").bucket).toBe("d1_30"); // 30 days
    expect(ageing("2026-09-09", "2026-10-10").bucket).toBe("d31_60"); // 31 days
    expect(ageing("2026-08-11", "2026-10-10").bucket).toBe("d31_60"); // 60 days
    expect(ageing("2026-08-10", "2026-10-10").bucket).toBe("d61_90"); // 61 days
    expect(ageing("2026-07-12", "2026-10-10").bucket).toBe("d61_90"); // 90 days
    expect(ageing("2026-07-11", "2026-10-10")).toEqual({ daysOverdue: 91, bucket: "over_90" });
  });
});

describe("the days an export covers", () => {
  const ok = (from: string, to: string): boolean => exportRangeSchema.safeParse({ from, to }).success;

  it("are two real dates, the first not after the last", () => {
    expect(ok("2026-04-01", "2026-04-01")).toBe(true);
    expect(ok("2026-04-01", "2027-03-31")).toBe(true);
    expect(ok("2026-04-02", "2026-04-01")).toBe(false);
    expect(ok("yesterday", "2026-04-01")).toBe(false);
    expect(ok("2026-02-30", "2026-04-01")).toBe(false);
    expect(ok("2026-04-01", "")).toBe(false);
    expect(exportRangeSchema.safeParse({ from: "2026-04-01" }).success).toBe(false);
    expect(exportRangeSchema.safeParse({ from: "2026-04-01", to: "2026-04-02", all: "1" }).success).toBe(
      false,
    );
  });

  it("are a year at most", () => {
    expect(ok("2026-04-01", "2027-04-02")).toBe(true);
    expect(ok("2026-04-01", "2027-04-03")).toBe(false);
  });
});
