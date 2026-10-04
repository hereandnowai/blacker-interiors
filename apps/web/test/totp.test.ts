import { describe, expect, it } from "vitest";
import { base32Decode, totp } from "../e2e/totp";

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890" in base32.
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP helper used by the end-to-end tests", () => {
  it("decodes base32 with spaces, dashes and lower case", () => {
    expect(base32Decode(SECRET).toString("ascii")).toBe("12345678901234567890");
    expect(base32Decode("gezd gnbv-gy3t qojq gezd gnbv gy3t qojq").toString("ascii")).toBe(
      "12345678901234567890",
    );
    expect(() => base32Decode("1!")).toThrow(/Invalid base32/);
  });

  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("matches the RFC 6238 vector at t=%i", (seconds, expected) => {
    expect(totp(SECRET, seconds * 1000).code).toBe(expected);
  });

  it("reports the 30 second step so callers can avoid reusing a code", () => {
    expect(totp(SECRET, 59_000).step).toBe(1);
    expect(totp(SECRET, 60_000).step).toBe(2);
  });
});
