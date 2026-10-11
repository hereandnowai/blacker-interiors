import { describe, expect, it } from "vitest";
import {
  DEFAULT_INTAKE,
  finishIntakeSchema,
  INTAKE_ABANDONED_DAYS,
  INTAKE_VISIT_DAYS,
  intakeRoomsSchema,
  intakeSettingsSchema,
  intakeUploadKey,
  startIntakeSchema,
} from "../src/intake.js";

const rates = { bedroom: "1500", kitchen: "2400.50" };
const on = { ...DEFAULT_INTAKE, enabled: true, rates: { essential: rates, standard: rates, premium: rates } };

describe("the settings of the public plan page", () => {
  it("are off until a workspace has set its own rates for every budget tier", () => {
    expect(intakeSettingsSchema.parse(DEFAULT_INTAKE)).toEqual(DEFAULT_INTAKE);
    expect(DEFAULT_INTAKE).toMatchObject({
      enabled: false,
      belowPercent: "10",
      abovePercent: "15",
      roundTo: "1000",
    });
    expect(intakeSettingsSchema.parse(on).enabled).toBe(true);
    // Switched on without rates, or with a tier that has none or only zeros: refused.
    expect(intakeSettingsSchema.safeParse({ ...DEFAULT_INTAKE, enabled: true }).success).toBe(false);
    const gap = { ...on, rates: { ...on.rates, premium: { bedroom: "0" } } };
    const refused = intakeSettingsSchema.safeParse(gap);
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(["rates"]);
    // Switched off, an unfinished rate card can be saved.
    expect(intakeSettingsSchema.safeParse({ ...gap, enabled: false }).success).toBe(true);
  });

  it("take plain amounts and percentages only", () => {
    for (const bad of [
      { ...on, belowPercent: "101" },
      { ...on, belowPercent: "-5" },
      { ...on, abovePercent: "ten" },
      { ...on, roundTo: "1,000" },
      { ...on, rates: { ...on.rates, standard: { bedroom: "1500.555" } } },
      { ...on, rates: { ...on.rates, standard: { "Bed room": "1500" } } },
      { ...on, currency: "INR" },
    ])
      expect(intakeSettingsSchema.safeParse(bad).success).toBe(false);
    expect(intakeSettingsSchema.parse({ ...on, belowPercent: " 7.5 ", abovePercent: "120" })).toMatchObject({
      belowPercent: "7.5",
      abovePercent: "120",
    });
  });
});

describe("what a visitor sends", () => {
  it("starts with a proof that a person is there and an answer to the notice", () => {
    expect(startIntakeSchema.parse({ captcha: "x", consent: "declined", locale: "ta" })).toEqual({
      captcha: "x",
      consent: "declined",
      locale: "ta",
    });
    expect(startIntakeSchema.safeParse({ captcha: "x", consent: "maybe", locale: "en" }).success).toBe(false);
    expect(startIntakeSchema.safeParse({ captcha: "", consent: "granted", locale: "en" }).success).toBe(
      false,
    );
    expect(startIntakeSchema.safeParse({ captcha: "x", consent: "granted", locale: "fr" }).success).toBe(
      false,
    );
  });

  it("has rooms with a name, a kind and two sizes, at least one", () => {
    const room = { name: " Bed room ", type: "bedroom", width: `10'0"`, length: `12'0"` };
    expect(intakeRoomsSchema.parse({ rooms: [room] }).rooms[0]?.name).toBe("Bed room");
    expect(intakeRoomsSchema.safeParse({ rooms: [] }).success).toBe(false);
    expect(intakeRoomsSchema.safeParse({ rooms: [{ ...room, width: "" }] }).success).toBe(false);
    expect(intakeRoomsSchema.safeParse({ rooms: [{ ...room, price: "1" }] }).success).toBe(false);
    expect(intakeRoomsSchema.safeParse({ rooms: Array.from({ length: 41 }, () => room) }).success).toBe(
      false,
    );
  });

  it("ends with a style, a budget tier and who they are", () => {
    const who = { style: "modern", budgetTier: "standard", name: "Lakshmi", phone: "98765 43210" };
    expect(finishIntakeSchema.parse(who)).toEqual({ ...who, marketingConsent: false });
    expect(
      finishIntakeSchema.parse({ ...who, email: "l@example.com", city: "Chennai", marketingConsent: true }),
    ).toMatchObject({
      email: "l@example.com",
      marketingConsent: true,
    });
    for (const bad of [
      { style: "baroque" },
      { budgetTier: "cheap" },
      { name: "" },
      { phone: "" },
      { email: "not an address" },
    ])
      expect(finishIntakeSchema.safeParse({ ...who, ...bad }).success).toBe(false);
  });

  it("keeps an upload under the workspace and the visit", () => {
    expect(intakeUploadKey("t-1", "i-1", "image/png")).toBe("tenants/t-1/plan_intakes/i-1/upload.png");
    expect(intakeUploadKey("t-1", "i-1", "image/jpeg")).toBe("tenants/t-1/plan_intakes/i-1/upload.jpg");
  });
});

describe("how long an unfinished visit lasts", () => {
  it("is removed only once nobody can come back to it", () => {
    expect(INTAKE_VISIT_DAYS).toBe(7);
    expect(INTAKE_ABANDONED_DAYS).toBeGreaterThan(INTAKE_VISIT_DAYS);
  });
});
