import { DEFAULT_BILLING_SETTINGS } from "@designos/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const OWNER = "bill-owner@blacker.example";
const ACCOUNTS = "bill-accounts@blacker.example";
const DESIGNER = "bill-designer@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";

const call = (method: "get" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const FULL = {
  taxNumber: "33aabcu9603r1zm",
  serviceCode: "995473",
  upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
  bank: {
    accountName: "Blacker Interiors",
    accountNumber: "0123 4567 8901",
    bankName: "State Bank of India",
    branch: "Aminjikarai",
    code: "sbin0001234",
  },
  prefixes: { tax_invoice: "BI", proforma: "PI", receipt: "RCT", credit_note: "CN" },
  contractPrefix: "BIC",
  dueDays: 10,
  financialYearStartMonth: null,
  ledgers: {
    sales: "Sales - Interiors",
    cgst: "CGST",
    sgst: "SGST",
    igst: "IGST",
    vat: "VAT",
    rounding: "Round Off",
  },
};

beforeAll(async () => {
  h = await startApp();
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
});

afterAll(async () => {
  // Leave the workspace as it was for whoever comes next.
  await call("put", "/billing-settings", OWNER).send(DEFAULT_BILLING_SETTINGS).expect(200);
  await h.close();
});

describe("billing settings", () => {
  it("start empty, and say what an invoice would lack", async () => {
    const india = await call("get", "/billing-settings", ACCOUNTS).expect(200);
    expect(india.body).toEqual({
      settings: DEFAULT_BILLING_SETTINGS,
      // India's financial year starts in April; a service code is India's rule.
      financialYearStartMonth: 4,
      missing: ["taxNumber", "payment", "serviceCode"],
    });
    const uae = await call("get", "/billing-settings", UAE_ADMIN, "test-interiors").expect(200);
    expect(uae.body).toMatchObject({ financialYearStartMonth: 1, missing: ["taxNumber", "payment"] });
    // Someone who does not read invoices does not read these either.
    await call("get", "/billing-settings", DESIGNER).expect(403);
  });

  it("are changed by whoever looks after the workspace's settings, as a whole", async () => {
    await call("put", "/billing-settings", ACCOUNTS).send(FULL).expect(403);
    await call("put", "/billing-settings", OWNER)
      .send({ ...FULL, upi: { address: "not a upi id", payeeName: "x" } })
      .expect(400);
    await call("put", "/billing-settings", OWNER).send({ dueDays: 10 }).expect(400);
    const saved = await call("put", "/billing-settings", OWNER).send(FULL).expect(200);
    expect(saved.body.settings).toEqual({
      ...FULL,
      taxNumber: "33AABCU9603R1ZM",
      bank: { ...FULL.bank, code: "SBIN0001234" },
    });
    expect(saved.body.missing).toEqual([]);
    expect((await call("get", "/billing-settings", ACCOUNTS).expect(200)).body.settings.dueDays).toBe(10);
    // A financial year of the workspace's own choosing.
    const july = await call("put", "/billing-settings", OWNER)
      .send({ ...FULL, financialYearStartMonth: 7, bank: null })
      .expect(200);
    expect(july.body).toMatchObject({ financialYearStartMonth: 7, missing: [] });
    // The other workspace has its own, untouched.
    const uae = await call("get", "/billing-settings", UAE_ADMIN, "test-interiors").expect(200);
    expect(uae.body.settings).toEqual(DEFAULT_BILLING_SETTINGS);

    const audit = await h.pool.query(
      "SELECT action, after FROM app.audit_events WHERE entity_type='billing_settings' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows[0].action).toContain("PUT");
    expect(audit.rows[0].after.settings).toMatchObject({ contractPrefix: "BIC", financialYearStartMonth: 7 });
  });
});
