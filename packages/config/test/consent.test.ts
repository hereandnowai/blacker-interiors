import { describe, expect, it } from "vitest";
import {
  CONSENT_PURPOSES,
  CONSENT_TEXT_VERSIONS,
  isConsentCurrent,
  isConsentPurpose,
} from "../src/consent.js";

describe("consent definitions", () => {
  it("has a text version for every purpose", () => {
    for (const p of CONSENT_PURPOSES) expect(CONSENT_TEXT_VERSIONS[p]).toMatch(/^\d{4}-\d{2}-/);
  });
  it("recognises purposes", () => {
    expect(isConsentPurpose("privacy_notice")).toBe(true);
    expect(isConsentPurpose("tracking")).toBe(false);
    expect(isConsentPurpose(undefined)).toBe(false);
  });
  it("is current only for a grant of the current text version", () => {
    const v = CONSENT_TEXT_VERSIONS.privacy_notice;
    expect(isConsentCurrent("privacy_notice", { decision: "granted", textVersion: v })).toBe(true);
    expect(isConsentCurrent("privacy_notice", { decision: "granted", textVersion: "old" })).toBe(false);
    expect(isConsentCurrent("privacy_notice", { decision: "declined", textVersion: v })).toBe(false);
    expect(isConsentCurrent("privacy_notice", { decision: "withdrawn", textVersion: v })).toBe(false);
    expect(isConsentCurrent("privacy_notice", undefined)).toBe(false);
  });
});
