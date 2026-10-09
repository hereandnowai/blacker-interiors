import { describe, expect, it } from "vitest";
import { csvCell, errorReportCsv } from "../src/lib/import-report";

describe("csvCell", () => {
  it("quotes what needs quoting and doubles quotes", () => {
    expect(csvCell("Chennai")).toBe("Chennai");
    expect(csvCell("Anna Nagar, Chennai")).toBe('"Anna Nagar, Chennai"');
    expect(csvCell('3BHK "sea view"')).toBe('"3BHK ""sea view"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("")).toBe("");
  });

  it("defuses values a spreadsheet would run as a formula", () => {
    expect(csvCell('=HYPERLINK("http://evil.example","x")')).toBe(
      '"\'=HYPERLINK(""http://evil.example"",""x"")"',
    );
    expect(csvCell("+919884225678")).toBe("'+919884225678");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("a=b")).toBe("a=b"); // only the first character matters
  });
});

describe("errorReportCsv", () => {
  it("lists each row with its number, its problems in words, and the row as it was uploaded", () => {
    const csv = errorReportCsv(
      [
        { line: 3, errors: ["name_required", "phone_invalid"], raw: { Name: "", Phone: "12345" } },
        { line: 7, errors: ["email_invalid"], raw: { Name: "Farid, H", Email: "farid@", Phone: "" } },
        { line: 9, errors: ["unknown_code"] },
      ],
      (code) =>
        ({ name_required: "Name is missing", phone_invalid: "Phone number is not valid" })[code] ?? code,
      ["Row", "Problems"],
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "Row,Problems,Name,Phone,Email",
      "3,Name is missing; Phone number is not valid,,12345,",
      '7,email_invalid,"Farid, H",,farid@',
      "9,unknown_code,,,",
      "",
    ]);
  });

  it("is just the header when there is nothing to report", () => {
    expect(errorReportCsv([], (c) => c, ["Row", "Problems"]).slice(1)).toBe("Row,Problems\r\n");
  });
});
