import sharp from "sharp";
import type { Box } from "./rules.js";

/** The longest side a picture is worked on at: enough to read small lettering, small enough to be quick. */
export const MAX_SIDE = 3000;

export interface Picture {
  /** PNG bytes. */
  bytes: Uint8Array;
  width: number;
  height: number;
}
/** The part of a picture to keep, in fractions of its width and height (the person's crop to the plan). */
export interface Crop {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class PictureError extends Error {}

/**
 * Makes a picture ready to be read and covered: turned the way its camera held it, cut to the person's crop if
 * there is one, no larger than `MAX_SIDE`, as a PNG. Everything after this works on these pixels, so that a box
 * found by reading is the same box when covering.
 */
export async function prepare(image: Uint8Array, crop?: Crop): Promise<Picture> {
  try {
    let turned = sharp(image, { limitInputPixels: 100_000_000 }).rotate();
    if (crop) {
      const { data, info } = await turned.png().toBuffer({ resolveWithObject: true });
      const clamp = (n: number): number => Math.min(Math.max(n, 0), 1);
      const left = Math.round(clamp(crop.left) * info.width);
      const top = Math.round(clamp(crop.top) * info.height);
      const width = Math.max(1, Math.min(Math.round(clamp(crop.width) * info.width), info.width - left));
      const height = Math.max(1, Math.min(Math.round(clamp(crop.height) * info.height), info.height - top));
      turned = sharp(data).extract({ left, top, width, height });
    }
    const { data, info } = await turned
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.height };
  } catch (err) {
    throw new PictureError(
      `not a picture that can be read: ${err instanceof Error ? err.message : "unknown"}`,
    );
  }
}

/**
 * Covers boxes of a prepared picture with flat grey. Covered, not blurred: what was under a box cannot be brought
 * back from the result by any sharpening. Boxes are cut to the picture; an empty list gives the picture back.
 */
export async function coverBoxes(picture: Picture, boxes: readonly Box[]): Promise<Picture> {
  const rects = boxes
    .map((b) => ({
      x: Math.max(0, Math.floor(b.x0)),
      y: Math.max(0, Math.floor(b.y0)),
      x1: Math.min(picture.width, Math.ceil(b.x1)),
      y1: Math.min(picture.height, Math.ceil(b.y1)),
    }))
    .filter((r) => r.x1 > r.x && r.y1 > r.y);
  if (rects.length === 0) return picture;
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(picture.width)}" height="${String(picture.height)}">${rects
    .map(
      (r) =>
        `<rect x="${String(r.x)}" y="${String(r.y)}" width="${String(r.x1 - r.x)}" height="${String(r.y1 - r.y)}" fill="#8f8f8f"/>`,
    )
    .join("")}</svg>`;
  const { data, info } = await sharp(picture.bytes)
    .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
    .png()
    .toBuffer({ resolveWithObject: true });
  return { bytes: new Uint8Array(data), width: info.width, height: info.height };
}
