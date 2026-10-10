import type { Pt, Scale } from "./generated/floorplan.js";
import type { Vec } from "./geometry.js";

export class ScaleError extends Error {
  constructor(readonly code: "no_length" | "not_calibrated") {
    super(
      code === "no_length"
        ? "A scale needs a length above nothing on both sides"
        : "The plan has no scale yet",
    );
    this.name = "ScaleError";
  }
}

/**
 * The scale of a traced plan from one known measurement (PRD M3 "scale calibration"): a stretch that is so many
 * pixels long on the picture and so long in the flat.
 */
export function calibrate(pixelLength: number, realLengthUm: number): Scale {
  if (
    !(pixelLength > 0) ||
    !Number.isFinite(pixelLength) ||
    !Number.isInteger(realLengthUm) ||
    realLengthUm <= 0
  )
    throw new ScaleError("no_length");
  return {
    status: "calibrated",
    umPerPixel: realLengthUm / pixelLength,
    calibratedFrom: { pixelLength, realLengthUm },
  };
}

/** A point of the picture, in pixels, as a point of the flat in whole micrometres. */
export function toPlan(scale: Scale, pixel: Vec): Pt {
  if (scale.status !== "calibrated" || scale.umPerPixel === undefined) throw new ScaleError("not_calibrated");
  return { x: Math.round(pixel.x * scale.umPerPixel), y: Math.round(pixel.y * scale.umPerPixel) };
}

/** A point of the flat as a point of the picture, in pixels (not rounded: the canvas draws between pixels). */
export function toPicture(scale: Scale, point: Pt): Vec {
  if (scale.status !== "calibrated" || scale.umPerPixel === undefined) throw new ScaleError("not_calibrated");
  return { x: point.x / scale.umPerPixel, y: point.y / scale.umPerPixel };
}
