import { z } from "zod";

/**
 * What a workspace prints at the top and the bottom of its documents (PRD M8 and ADR-0003, Phase 2 S8): two colours,
 * where to reach the firm, and who signs. Kept in the workspace's settings under `LETTERHEAD_KEY`; the logo is a
 * file in the object store, described under `LETTERHEAD_LOGO_KEY`. Everything is optional: a workspace that has set
 * nothing gets its name in type on a neutral band.
 */
export const LETTERHEAD_KEY = "letterhead";
export const LETTERHEAD_LOGO_KEY = "letterhead.logo";

const line = (max: number) => z.string().trim().min(1).max(max).nullable().default(null);
/** A colour reaches a style sheet, so it is a plain six-digit hex colour and nothing else. */
const colour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase())
  .nullable()
  .default(null);

export const letterheadSchema = z
  .object({
    bandColour: colour,
    footerColour: colour,
    address: line(300),
    phone: line(40),
    email: z.email().max(254).nullable().default(null),
    website: line(120),
    signatoryName: line(120),
    signatoryTitle: line(120),
  })
  .strict();
export type LetterheadSettings = z.infer<typeof letterheadSchema>;

export const EMPTY_LETTERHEAD: LetterheadSettings = letterheadSchema.parse({});

/** A logo is a picture a browser shows as is: no SVG, which can carry scripts. At most half a megabyte. */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];
export const LOGO_MAX_BYTES = 500_000;

/** A logo as it is sent to the API: what kind of picture it is, and the picture in base64. */
export const logoUploadSchema = z
  .object({
    contentType: z.enum(LOGO_TYPES),
    data: z
      .string()
      .min(1)
      .max(Math.ceil(LOGO_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();

/** Where the logo is kept, as the settings remember it. */
export const letterheadLogoSchema = z
  .object({
    key: z.string().min(1).max(512),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    contentType: z.enum(LOGO_TYPES),
    bytes: z.number().int().positive().max(LOGO_MAX_BYTES),
  })
  .strict();
export type LetterheadLogo = z.infer<typeof letterheadLogoSchema>;

/** What a file really is, from its first bytes; null when it is none of the kinds a logo may be. */
export function sniffLogoType(bytes: Uint8Array): LogoType | null {
  const starts = (...signature: number[]): boolean => signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  return null;
}
