import { describe, expect, it } from "vitest";
import { CUT_LIST_COLUMNS, cutListCsv, parseCutListCsv } from "../src/production/cut-list-csv.js";

const side = {
  part: "Side panel",
  lengthMm: "2100",
  widthMm: "560",
  thicknessMm: "18",
  quantity: 2,
  material: "Plywood BWP",
  bandLong: 2,
  bandShort: 0,
};

describe("a cut list as a CSV file", () => {
  it("goes out with its columns named, and comes back in as it was", () => {
    const shelf = { ...side, part: 'Shelf, "fixed"', lengthMm: "864.5", quantity: 5, bandLong: 1 };
    const text = cutListCsv([side, shelf]);
    expect(text.startsWith("\uFEFF")).toBe(true);
    const lines = text.slice(1).split("\r\n");
    expect(lines[0]).toBe(CUT_LIST_COLUMNS.join(","));
    expect(lines[1]).toBe("Side panel,2100,560,18,2,Plywood BWP,2,0");
    expect(lines[2]).toBe('"Shelf, ""fixed""",864.5,560,18,5,Plywood BWP,1,0');
    expect(parseCutListCsv(text)).toEqual({ ok: true, parts: [side, shelf] });
  });

  it("does not let a name run as a formula in a spreadsheet, and reads it back as it was typed", () => {
    const risky = { ...side, part: "=SUM(A1)", material: "@board" };
    const text = cutListCsv([risky]);
    expect(text).toContain("'=SUM(A1)");
    expect(text).toContain("'@board");
    expect(parseCutListCsv(text)).toEqual({ ok: true, parts: [risky] });
  });

  it("is read without a heading row, with blank rows, and with the edge columns left out", () => {
    const read = parseCutListCsv("Door,1800,450,18,4,MDF\n\n ,,,\nBack,2100,900,6,1,Plywood,,\n");
    expect(read).toEqual({
      ok: true,
      parts: [
        {
          part: "Door",
          lengthMm: "1800",
          widthMm: "450",
          thicknessMm: "18",
          quantity: 4,
          material: "MDF",
          bandLong: 0,
          bandShort: 0,
        },
        {
          part: "Back",
          lengthMm: "2100",
          widthMm: "900",
          thicknessMm: "6",
          quantity: 1,
          material: "Plywood",
          bandLong: 0,
          bandShort: 0,
        },
      ],
    });
  });

  it("says what is wrong, and in which row of the file", () => {
    const head = `${CUT_LIST_COLUMNS.join(",")}\n`;
    const problem = (rows: string) => parseCutListCsv(`${head}${rows}`);
    expect(parseCutListCsv("")).toEqual({ ok: false, problem: "empty" });
    expect(parseCutListCsv(head)).toEqual({ ok: false, problem: "empty" });
    expect(parseCutListCsv("PK\u0000\u0003")).toEqual({ ok: false, problem: "unreadable" });
    expect(problem("Door,1800,450\n")).toEqual({ ok: false, problem: "columns", line: 2 });
    expect(problem(",1800,450,18,4,MDF\n")).toEqual({ ok: false, problem: "part", line: 2 });
    expect(problem("Door,1800,450,18,4,MDF\nDoor,0,450,18,4,MDF\n")).toEqual({
      ok: false,
      problem: "length",
      line: 3,
    });
    expect(problem("Door,1800,wide,18,4,MDF\n")).toEqual({ ok: false, problem: "width", line: 2 });
    expect(problem("Door,1800,450,18.1234,4,MDF\n")).toEqual({ ok: false, problem: "thickness", line: 2 });
    expect(problem("Door,1800,450,18,2.5,MDF\n")).toEqual({ ok: false, problem: "quantity", line: 2 });
    expect(problem("Door,1800,450,18,four,MDF\n")).toEqual({ ok: false, problem: "quantity", line: 2 });
    expect(problem("Door,1800,450,18,4,\n")).toEqual({ ok: false, problem: "material", line: 2 });
    expect(problem("Door,1800,450,18,4,MDF,3,0\n")).toEqual({ ok: false, problem: "band", line: 2 });
    expect(problem("Door,1800,450,18,4,MDF,0,all\n")).toEqual({ ok: false, problem: "band", line: 2 });
    const many = Array.from({ length: 501 }, () => "Door,1800,450,18,4,MDF").join("\n");
    expect(parseCutListCsv(many)).toEqual({ ok: false, problem: "too_many" });
  });
});
