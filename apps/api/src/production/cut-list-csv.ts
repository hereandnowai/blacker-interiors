import { CUT_LIST_PARTS_MAX, cutListPartSchema, type CutListPart } from "@designos/config";
import Papa from "papaparse";
import { csvText } from "../billing/exports.js";

/**
 * The cut list of a production order as a CSV file (P5-Q8): out for the factory, and in from a spreadsheet. Pure:
 * text in, checked parts out, and the other way round. The columns are fixed and in this order; sizes are in
 * millimetres; the last two say how many of the two long edges and of the two short ones are banded (0, 1 or 2).
 */
export const CUT_LIST_COLUMNS = [
  "Part",
  "Length (mm)",
  "Width (mm)",
  "Thickness (mm)",
  "Quantity",
  "Material",
  "Long edges banded",
  "Short edges banded",
] as const;

export type CutListCsvProblem =
  | "empty"
  | "unreadable"
  | "too_many"
  | "columns"
  | "part"
  | "length"
  | "width"
  | "thickness"
  | "quantity"
  | "material"
  | "band";

export type CutListCsvResult =
  | { ok: true; parts: CutListPart[] }
  /** `line` is the row's number in the file, counted from one, when the problem is with one row. */
  | { ok: false; problem: CutListCsvProblem; line?: number };

/** The byte-order mark makes spreadsheet programs read Tamil and Arabic text as UTF-8. */
export function cutListCsv(parts: readonly CutListPart[]): string {
  const rows = [
    [...CUT_LIST_COLUMNS],
    ...parts.map((p) => [
      csvText(p.part),
      p.lengthMm,
      p.widthMm,
      p.thicknessMm,
      String(p.quantity),
      csvText(p.material),
      String(p.bandLong),
      String(p.bandShort),
    ]),
  ];
  return `\uFEFF${rows.map((row) => row.join(",")).join("\r\n")}\r\n`;
}

const NUMBER = /^\d+(\.\d+)?$/;
/** Text as it was typed: the apostrophe an export puts before what a spreadsheet would run as a formula goes. */
const typed = (cell: string): string => cell.trim().replace(/^'(?=[=+\-@])/, "");
const FIELD: Record<string, CutListCsvProblem> = {
  part: "part",
  lengthMm: "length",
  widthMm: "width",
  thicknessMm: "thickness",
  quantity: "quantity",
  material: "material",
  bandLong: "band",
  bandShort: "band",
};

export function parseCutListCsv(text: string): CutListCsvResult {
  // A spreadsheet saved under a .csv name is not text: it is full of zero bytes.
  if (text.includes(String.fromCharCode(0))) return { ok: false, problem: "unreadable" };
  const withoutMark = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // the byte-order mark Excel adds
  const records = Papa.parse<string[]>(withoutMark, { skipEmptyLines: false }).data;
  // Blank rows are skipped but still counted, so that a row's number here is its number in the spreadsheet.
  const rows = records
    .map((cells, index) => ({ cells: cells.map((cell) => cell.trim()), line: index + 1 }))
    .filter(({ cells }) => cells.some((cell) => cell !== ""));
  // The first row names the columns unless it already holds a size.
  if (rows[0] && !NUMBER.test(rows[0].cells[1] ?? "")) rows.shift();
  if (rows.length === 0) return { ok: false, problem: "empty" };
  if (rows.length > CUT_LIST_PARTS_MAX) return { ok: false, problem: "too_many" };
  const parts: CutListPart[] = [];
  for (const { cells, line } of rows) {
    if (cells.length < 6) return { ok: false, problem: "columns", line };
    const band = (cell: string | undefined): number => (cell === undefined || cell === "" ? 0 : Number(cell));
    const checked = cutListPartSchema.safeParse({
      part: typed(cells[0] ?? ""),
      lengthMm: cells[1],
      widthMm: cells[2],
      thicknessMm: cells[3],
      quantity: NUMBER.test(cells[4] ?? "") ? Number(cells[4]) : Number.NaN,
      material: typed(cells[5] ?? ""),
      bandLong: band(cells[6]),
      bandShort: band(cells[7]),
    });
    if (!checked.success) {
      const field = String(checked.error.issues[0]?.path[0] ?? "");
      return { ok: false, problem: FIELD[field] ?? "columns", line };
    }
    parts.push(checked.data);
  }
  return { ok: true, parts };
}
