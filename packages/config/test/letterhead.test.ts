import { describe, expect, it } from "vitest";
import {
  EMPTY_LETTERHEAD,
  letterheadLogoSchema,
  letterheadSchema,
  LOGO_MAX_BYTES,
  sniffLogoType,
} from "../src/index.js";

describe("a workspace's letterhead", () => {
  it("is empty until something is set, and keeps what is typed tidy", () => {
    expect(EMPTY_LETTERHEAD).toEqual({
      bandColour: null,
      footerColour: null,
      address: null,
      phone: null,
      email: null,
      website: null,
      signatoryName: null,
      signatoryTitle: null,
    });
    expect(
      letterheadSchema.parse({
        bandColour: " #EFE3D5 ",
        address: "  #685, 2nd floor, P.H.Road  ",
        email: "hello@blacker.example",
        signatoryName: "K. Kulasekaran",
      }),
    ).toMatchObject({
      bandColour: "#efe3d5",
      footerColour: null,
      address: "#685, 2nd floor, P.H.Road",
      email: "hello@blacker.example",
      signatoryName: "K. Kulasekaran",
      signatoryTitle: null,
    });
  });

  it("lets only a plain hex colour through, and refuses what is not an address to write to", () => {
    for (const bad of ["red", "#fff", "#12345g", "rgb(1,2,3)", "#efe3d5;} body{display:none"])
      expect(letterheadSchema.safeParse({ bandColour: bad }).success, bad).toBe(false);
    expect(letterheadSchema.safeParse({ email: "not an address" }).success).toBe(false);
    expect(letterheadSchema.safeParse({ address: "" }).success).toBe(false);
    expect(letterheadSchema.safeParse({ address: "x".repeat(301) }).success).toBe(false);
    expect(letterheadSchema.safeParse({ logo: "data:image/png;base64,AAAA" }).success).toBe(false);
  });

  it("knows a logo by its first bytes, not by what it is called", () => {
    const file = (...start: number[]): Uint8Array => Uint8Array.from([...start, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(sniffLogoType(file(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffLogoType(file(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffLogoType(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toBe(
      "image/webp",
    );
    // A RIFF file that is not WebP, an SVG, a GIF, and nothing at all.
    expect(
      sniffLogoType(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45])),
    ).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode("GIF89a........"))).toBeNull();
    expect(sniffLogoType(new Uint8Array())).toBeNull();
  });

  it("remembers where a logo is kept, with its checksum and size", () => {
    const logo = {
      key: "tenants/t/letterhead/logo.png",
      sha256: "a".repeat(64),
      contentType: "image/png",
      bytes: 1,
    };
    expect(letterheadLogoSchema.parse(logo)).toEqual(logo);
    expect(letterheadLogoSchema.safeParse({ ...logo, contentType: "image/svg+xml" }).success).toBe(false);
    expect(letterheadLogoSchema.safeParse({ ...logo, bytes: LOGO_MAX_BYTES + 1 }).success).toBe(false);
    expect(letterheadLogoSchema.safeParse({ ...logo, sha256: "abc" }).success).toBe(false);
  });
});
