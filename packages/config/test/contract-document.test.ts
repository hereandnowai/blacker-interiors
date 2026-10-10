import { describe, expect, it } from "vitest";
import {
  contractClauseSchema,
  contractDocumentSchema,
  contractTemplateSchema,
  MERGE_FIELDS,
  mergeDocument,
  mergeText,
  type MergeValues,
} from "../src/index.js";

const VALUES: MergeValues = {
  "workspace.name": "Blacker Interiors",
  "client.name": "Sangeetha R",
  "contract.number": "C-2026-0001",
  "contract.total": "₹21,27,968.00",
  "property.address": "  ",
};

describe("merge fields", () => {
  it("are filled in wherever they are named, with or without spaces inside the braces", () => {
    expect(mergeText("Between {{workspace.name}} and {{ client.name }} ({{client.name}}).", VALUES)).toEqual({
      merged: "Between Blacker Interiors and Sangeetha R (Sangeetha R).",
      unknown: [],
      empty: [],
    });
  });

  it("leave what is no field, and a field without a value, as written, and say so", () => {
    expect(
      mergeText("For {{clinet.name}} at {{property.address}}, on {{contract.date}}. {{}}", VALUES),
    ).toEqual({
      merged: "For {{clinet.name}} at {{property.address}}, on {{contract.date}}. {{}}",
      unknown: ["clinet.name", ""],
      empty: ["property.address", "contract.date"],
    });
    // Single braces and text that only looks similar are not fields.
    expect(mergeText("Use {client.name} or { {x} }.", VALUES)).toEqual({
      merged: "Use {client.name} or { {x} }.",
      unknown: [],
      empty: [],
    });
  });

  it("put a value in as it is, even when it looks like a field itself", () => {
    expect(mergeText("{{client.name}}", { "client.name": "{{workspace.name}}" }).merged).toBe(
      "{{workspace.name}}",
    );
  });

  it("are filled in through a whole document, headings too", () => {
    const result = mergeDocument(
      {
        sections: [
          {
            heading: "Parties",
            clauses: ["{{workspace.name}} and {{client.name}}.", "At {{property.address}}."],
          },
          { heading: "Price for {{contract.number}}", clauses: ["{{contract.total}} ({{total}})"] },
        ],
      },
      VALUES,
    );
    expect(result.merged.sections).toEqual([
      { heading: "Parties", clauses: ["Blacker Interiors and Sangeetha R.", "At {{property.address}}."] },
      { heading: "Price for C-2026-0001", clauses: ["₹21,27,968.00 ({{total}})"] },
    ]);
    expect(result.unknown).toEqual(["total"]);
    expect(result.empty).toEqual(["property.address"]);
  });

  it("have plain names", () => {
    for (const name of MERGE_FIELDS) expect(name).toMatch(/^[a-z]+\.[a-z_]+$/);
    expect(new Set(MERGE_FIELDS).size).toBe(MERGE_FIELDS.length);
  });
});

describe("a contract's wording", () => {
  it("is sections of clauses, trimmed, with nothing empty in it", () => {
    expect(
      contractDocumentSchema.parse({ sections: [{ heading: " Scope ", clauses: [" As quoted. "] }] }),
    ).toEqual({ sections: [{ heading: "Scope", clauses: ["As quoted."] }] });
    expect(contractDocumentSchema.safeParse({ sections: [{ heading: "", clauses: [] }] }).success).toBe(
      false,
    );
    expect(
      contractDocumentSchema.safeParse({ sections: [{ heading: "Scope", clauses: [" "] }] }).success,
    ).toBe(false);
    expect(contractDocumentSchema.safeParse({ sections: [], notes: "x" }).success).toBe(false);
    expect(
      contractDocumentSchema.safeParse({ sections: [{ heading: "Long", clauses: ["x".repeat(5001)] }] })
        .success,
    ).toBe(false);
  });

  it("is kept as named templates and as clauses in a library", () => {
    expect(contractTemplateSchema.safeParse({ name: "Standard", content: { sections: [] } }).success).toBe(
      true,
    );
    expect(contractTemplateSchema.safeParse({ name: " ", content: { sections: [] } }).success).toBe(false);
    expect(contractClauseSchema.parse({ title: " Warranty ", body: " One year. " })).toEqual({
      title: "Warranty",
      body: "One year.",
    });
    expect(contractClauseSchema.safeParse({ title: "Warranty", body: "" }).success).toBe(false);
  });
});
