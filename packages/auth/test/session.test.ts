import { describe, expect, it } from "vitest";
import { parseSessionKey, sealSession, unsealSession } from "../src/session.js";

const key = parseSessionKey(Buffer.alloc(32, 7).toString("base64"));
const T0 = new Date("2026-10-04T10:00:00Z");

describe("sealed sessions", () => {
  it("round-trips a payload and hides its content", async () => {
    const marker = "user-marker-9f3a7c1e5d2b8a40";
    const sealed = await sealSession({ userId: marker, roles: ["a", "b"], mfa: true }, key, 3600, T0);
    expect(sealed.split(".")).toHaveLength(5); // JWE compact form
    // A long unique marker cannot appear in random ciphertext by chance, in either the raw or the base64-decoded parts.
    expect(sealed).not.toContain(marker);
    for (const part of sealed.split("."))
      expect(Buffer.from(part, "base64url").toString("latin1")).not.toContain(marker);
    expect(await unsealSession(sealed, key, new Date(T0.getTime() + 1000))).toEqual({
      userId: marker,
      roles: ["a", "b"],
      mfa: true,
    });
  });

  it("returns null when expired, tampered or sealed with another key", async () => {
    const sealed = await sealSession({ userId: "u1" }, key, 60, T0);
    expect(await unsealSession(sealed, key, new Date(T0.getTime() + 61_000))).toBeNull();
    expect(await unsealSession(`${sealed.slice(0, -2)}xx`, key, T0)).toBeNull();
    expect(
      await unsealSession(sealed, parseSessionKey(Buffer.alloc(32, 9).toString("base64")), T0),
    ).toBeNull();
    expect(await unsealSession("garbage", key, T0)).toBeNull();
  });

  it("only accepts a 32-byte key", () => {
    expect(() => parseSessionKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});
