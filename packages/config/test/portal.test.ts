import { describe, expect, it } from "vitest";
import {
  clientOfSubject,
  designClientDecisionSchema,
  PORTAL_LINK_HOURS_INVITED,
  PORTAL_LINK_MINUTES_REQUESTED,
  PORTAL_QUOTE_STATUSES,
  PORTAL_SESSION_DAYS,
  portalSignInSchema,
  portalSubject,
} from "../src/portal.js";

const CLIENT = "0b0f3c1e-6f0f-4f5e-9a55-0d6a3f1f2a10";

describe("a client's way into the portal", () => {
  it("names the client in a link's subject, and reads it back", () => {
    expect(portalSubject(CLIENT)).toBe(`client:${CLIENT}`);
    expect(clientOfSubject(portalSubject(CLIENT))).toBe(CLIENT);
    expect(clientOfSubject(`vendor:${CLIENT}`)).toBeNull();
    expect(clientOfSubject("client:not-an-id")).toBeNull();
    expect(clientOfSubject(`client:${CLIENT} `)).toBeNull();
  });

  it("takes only a secret of the shape that is handed out", () => {
    expect(portalSignInSchema.safeParse({ token: "a".repeat(43) }).success).toBe(true);
    expect(portalSignInSchema.safeParse({ token: "a".repeat(42) }).success).toBe(false);
    expect(portalSignInSchema.safeParse({ token: `${"a".repeat(42)}!` }).success).toBe(false);
    expect(portalSignInSchema.safeParse({ token: "a".repeat(43), host: "x" }).success).toBe(false);
  });

  it("gives a link that staff send longer than one that was asked for, and a session a month", () => {
    expect(PORTAL_LINK_HOURS_INVITED * 60).toBeGreaterThan(PORTAL_LINK_MINUTES_REQUESTED);
    expect(PORTAL_SESSION_DAYS).toBe(30);
  });

  it("shows a client only the quote versions that went out to them", () => {
    expect([...PORTAL_QUOTE_STATUSES].sort()).toEqual(["accepted", "declined", "expired", "issued"]);
  });

  it("takes a client's answer to a design: yes as it is, or changes with what should change", () => {
    expect(designClientDecisionSchema.parse({ decision: "approved" })).toEqual({
      decision: "approved",
      note: null,
    });
    expect(designClientDecisionSchema.parse({ decision: "approved", note: "  Lovely  " }).note).toBe(
      "Lovely",
    );
    expect(designClientDecisionSchema.safeParse({ decision: "changes_requested" }).success).toBe(false);
    expect(designClientDecisionSchema.safeParse({ decision: "changes_requested", note: "   " }).success).toBe(
      false,
    );
    expect(
      designClientDecisionSchema.parse({ decision: "changes_requested", note: "A lighter wardrobe" }).note,
    ).toBe("A lighter wardrobe");
    expect(designClientDecisionSchema.safeParse({ decision: "maybe" }).success).toBe(false);
    expect(
      designClientDecisionSchema.safeParse({ decision: "approved", note: "x".repeat(1001) }).success,
    ).toBe(false);
  });
});
