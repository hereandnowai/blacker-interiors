import { dec, type Dec } from "./decimal.js";

/**
 * What a cut list adds up to (PRD M12, Phase 5 S6): per board (a material in a thickness) how many pieces, their
 * area, and the length of edge band they take. Exact arithmetic on decimals, rounded once at the end. This is the
 * net of the parts as listed: offcuts, saw kerf and the nesting of parts on boards are not worked out here.
 */
export class CutListError extends Error {
  constructor(
    readonly code: "invalid_size" | "invalid_quantity" | "invalid_band",
    /** The part the problem is with, counted from zero. */
    readonly at: number,
    message: string,
  ) {
    super(message);
  }
}

export interface CutPart {
  /** In millimetres, with up to three decimals. */
  lengthMm: string;
  widthMm: string;
  thicknessMm: string;
  /** How many of this part. */
  quantity: number;
  material: string;
  /** How many of the two long edges (the length), and of the two short ones (the width), are banded. */
  bandLong: number;
  bandShort: number;
}

export interface CutListBoard {
  material: string;
  thicknessMm: string;
  pieces: number;
  /** Square metres, to three decimals. */
  areaSqM: string;
  /** Metres of edge band, to three decimals. */
  bandM: string;
}

export interface CutListTotals {
  /** In the order the boards first appear in the list. */
  boards: CutListBoard[];
  pieces: number;
  areaSqM: string;
  bandM: string;
}

const SIZE = /^\d{1,7}(\.\d{1,3})?$/;
const MM_PER_M = dec("1000");
const MM2_PER_M2 = dec("1000000");

function size(value: string, at: number): Dec {
  if (!SIZE.test(value) || dec(value).isZero())
    throw new CutListError("invalid_size", at, "A size is more than nothing, with up to three decimals");
  return dec(value);
}

/** A thickness as it is written without trailing zeros, so that "18" and "18.000" are the same board. */
const plain = (value: Dec): string => {
  const text = value.toFixed(3);
  return text.replace(/\.?0+$/, "");
};

export function cutListTotals(parts: readonly CutPart[]): CutListTotals {
  const boards = new Map<
    string,
    { material: string; thicknessMm: string; pieces: number; mm2: Dec; mm: Dec }
  >();
  let pieces = 0;
  let mm2 = dec("0");
  let mm = dec("0");
  parts.forEach((part, at) => {
    const length = size(part.lengthMm, at);
    const width = size(part.widthMm, at);
    const thickness = plain(size(part.thicknessMm, at));
    if (!Number.isInteger(part.quantity) || part.quantity < 1 || part.quantity > 100000)
      throw new CutListError("invalid_quantity", at, "A part is cut a whole number of times");
    for (const band of [part.bandLong, part.bandShort])
      if (!Number.isInteger(band) || band < 0 || band > 2)
        throw new CutListError("invalid_band", at, "A part has two long edges and two short ones");
    const count = dec(String(part.quantity));
    const area = length.mul(width).mul(count);
    const band = length
      .mul(dec(String(part.bandLong)))
      .add(width.mul(dec(String(part.bandShort))))
      .mul(count);
    const material = part.material.trim();
    const key = `${material.toLowerCase()}\u0000${thickness}`;
    const board = boards.get(key) ?? {
      material,
      thicknessMm: thickness,
      pieces: 0,
      mm2: dec("0"),
      mm: dec("0"),
    };
    board.pieces += part.quantity;
    board.mm2 = board.mm2.add(area);
    board.mm = board.mm.add(band);
    boards.set(key, board);
    pieces += part.quantity;
    mm2 = mm2.add(area);
    mm = mm.add(band);
  });
  const sqM = (value: Dec): string => value.div(MM2_PER_M2, 3).toFixed(3);
  const metres = (value: Dec): string => value.div(MM_PER_M, 3).toFixed(3);
  return {
    boards: [...boards.values()].map((b) => ({
      material: b.material,
      thicknessMm: b.thicknessMm,
      pieces: b.pieces,
      areaSqM: sqM(b.mm2),
      bandM: metres(b.mm),
    })),
    pieces,
    areaSqM: sqM(mm2),
    bandM: metres(mm),
  };
}
