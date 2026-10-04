import { describe, expect, it } from "vitest";
import { assertUuid } from "../src/client.js";

describe("assertUuid", () => {
  it("accepts v4 and v7 uuids", () => {
    expect(() => {
      assertUuid("3f0c2d1e-9b8a-4c7d-8e6f-1a2b3c4d5e6f");
    }).not.toThrow();
    expect(() => {
      assertUuid("0190a5c5-7d3e-7a3b-9c1d-2e4f6a8b0c1d");
    }).not.toThrow();
  });
  it("rejects anything else, including injection attempts", () => {
    for (const bad of [
      "",
      "abc",
      "'; drop table x; --",
      "3f0c2d1e-9b8a-4c7d-8e6f-1a2b3c4d5e6",
      "3f0c2d1e9b8a4c7d8e6f1a2b3c4d5e6f",
    ]) {
      expect(() => {
        assertUuid(bad);
      }).toThrow(/Invalid tenant id/);
    }
  });
});
