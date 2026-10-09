import { describe, expect, it } from "vitest";
import { IMPORT_LIMITS, LEAD_CSV_TEMPLATE, parseLeadCsv } from "../src/imports/lead-csv.js";

const IN = { region: "IN", currency: "INR" };
const parse = (text: string, tenant = IN) => {
  const result = parseLeadCsv(text, tenant);
  if (!result.ok) throw new Error(`parse failed: ${result.reason}`);
  return result;
};
const failure = (text: string): string => {
  const result = parseLeadCsv(text, IN);
  return result.ok ? "ok" : result.reason;
};

describe("parseLeadCsv", () => {
  it("reads the template: every column understood, the example row ready to import", () => {
    const result = parse(LEAD_CSV_TEMPLATE);
    expect(result.ignoredColumns).toEqual([]);
    expect(result.columns).toHaveLength(11);
    expect(result.rows).toEqual([
      {
        line: 2,
        errors: [],
        lead: {
          name: "Meena Subramanian",
          phone: "+919884225678",
          email: "meena@example.com",
          source: "referral",
          propertyType: "apartment",
          configuration: "3BHK",
          locality: "Anna Nagar",
          city: "Chennai",
          budgetMinMinor: 150_000_000,
          budgetMaxMinor: 250_000_000,
          notes: "Kitchen and wardrobes first",
        },
      },
    ]);
  });

  it("understands everyday column names in any order, ignores the rest, and skips blank lines", () => {
    const result = parse(
      "\uFEFFS.No, Mobile ,CUSTOMER NAME,E-mail,Lead Source,Remarks,Assigned to\n" +
        '1,+971 50 123 4567,Farid Hussain,Farid@Example.AE,walk in,"Villa, full fit-out",Ravi\n' +
        "\n" +
        " , , , , , , \n" +
        "2,,Only A Name,,,,\n",
    );
    expect(result.ignoredColumns).toEqual(["S.No", "Assigned to"]);
    expect(result.rows.map((r) => r.line)).toEqual([2, 5]);
    expect(result.rows[0]?.lead).toMatchObject({
      name: "Farid Hussain",
      phone: "+971501234567",
      email: "farid@example.ae",
      source: "walk_in",
      notes: "Villa, full fit-out",
    });
    // No source column value: the lead is marked as imported.
    expect(result.rows[1]?.lead).toMatchObject({ name: "Only A Name", phone: null, source: "csv_import" });
  });

  it("uses the workspace's country for phone numbers and its currency for amounts", () => {
    const row = "Name,Phone,Budget\nNoor,050 123 9876,25000.50\n";
    expect(parse(row, { region: "AE", currency: "AED" }).rows[0]?.lead).toMatchObject({
      phone: "+971501239876",
      budgetMaxMinor: 2_500_050,
    });
    expect(parse(row, IN).rows[0]?.errors).toEqual(["phone_invalid"]);
  });

  it("says what is wrong with a row and keeps it as it was for the report", () => {
    const result = parse(
      "Name,Phone,Email,Source,Property type,Budget from,Budget up to,City\n" +
        ",12345,not-an-email,billboard,castle,abc,100,Chennai\n" +
        `${"x".repeat(201)},,,,,900,100,\n` +
        "Fine,,,,,,,\n",
    );
    expect(result.rows[0]).toEqual({
      line: 2,
      lead: null,
      errors: [
        "name_required",
        "phone_invalid",
        "email_invalid",
        "source_unknown",
        "property_type_unknown",
        "budget_invalid",
      ],
      raw: {
        Name: "",
        Phone: "12345",
        Email: "not-an-email",
        Source: "billboard",
        "Property type": "castle",
        "Budget from": "abc",
        "Budget up to": "100",
        City: "Chennai",
      },
    });
    expect(result.rows[1]?.errors).toEqual(["too_long", "budget_order"]);
    expect(result.rows[2]).toMatchObject({ line: 4, errors: [], lead: { name: "Fine" } });
  });

  it("uses the first of two columns that mean the same thing", () => {
    const result = parse("Name,Phone,Mobile\nA,98842 25678,98410 55501\n");
    expect(result.rows[0]?.lead?.phone).toBe("+919884225678");
    expect(result.ignoredColumns).toEqual(["Mobile"]);
  });

  it("refuses a file it cannot use, with the reason", () => {
    expect(failure("")).toBe("empty");
    expect(failure("Name,Phone\n")).toBe("empty");
    expect(failure("Name,Phone\n , \n\n")).toBe("empty");
    expect(failure("PK\u0003\u0004\u0000\u0000 not a text file")).toBe("unreadable");
    expect(failure("Phone,City\n98842 25678,Chennai\n")).toBe("no_name_column");
    expect(failure(`Name\n${"A\n".repeat(IMPORT_LIMITS.rows + 1)}`)).toBe("too_many_rows");
    expect(failure(`Name,Notes\nA,${"x".repeat(IMPORT_LIMITS.bytes)}\n`)).toBe("too_large");
    expect(failure(`Name\n${"A\n".repeat(IMPORT_LIMITS.rows)}`)).toBe("ok");
  });
});
