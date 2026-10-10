import { randomUUID } from "node:crypto";
import { quoteTemplateContentSchema } from "@designos/config";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  createQuoteTemplate,
  deleteQuoteTemplate,
  getQuoteTemplate,
  listQuoteTemplates,
  renameQuoteTemplate,
} from "../src/quote-templates.js";
import { findQuotes, getQuoteVersion } from "../src/quotes.js";
import {
  BLACKER_LETTERHEAD,
  BLACKER_REFERENCE_PROJECT,
  BLACKER_REFERENCE_TOTALS,
  BLACKER_TEMPLATE,
  BLACKER_TEMPLATE_NAME,
  feetToMillimetres,
  seedBlackerLetterhead,
  seedBlackerQuoteTemplate,
  seedBlackerReferenceQuote,
} from "../src/seed-reference.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `tpl-a-${tag}`],
    [T2, `tpl-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("the starter template", () => {
  it("is the reference estimate without that home's measurements, and is a valid template", () => {
    const parsed = quoteTemplateContentSchema.parse(BLACKER_TEMPLATE);
    expect(parsed.sections.map((s) => [s.title, s.lines.length])).toEqual([
      ["Kitchen", 9],
      ["Living", 9],
      ["Master Bedroom", 8],
      ["Bedroom-2", 8],
      ["Bedroom-3", 8],
      ["Miscellaneous", 4],
      ["Design and Logistics", 2],
    ]);
    const lines = parsed.sections.flatMap((s) => s.lines);
    expect(lines.every((l) => l.width == null && l.height == null && l.depth == null)).toBe(true);
    // An area belongs to the home; a count or a lump sum's number is kept as a starting point.
    expect(lines.filter((l) => l.kind === "measured").every((l) => l.quantity == null)).toBe(true);
    expect(lines.find((l) => l.description === "Curtain Rods-SS Rods")).toMatchObject({
      kind: "lump_sum",
      amount: "7950",
      quantity: "7",
      serial: 8,
    });
    expect(lines.find((l) => l.description === "Loft")).toEqual({
      description: "Loft",
      kind: "measured",
      unit: "sqft",
      rate: "950",
    });
    expect(parsed.schedule.map((m) => m.percent)).toEqual(["60", "30", "10"]);
    expect(parsed.terms.map((g) => [g.heading, g.items.length])).toEqual([
      ["Taxes", 1],
      ["Payment", 1],
      ["Validity", 1],
      ["Work Commencement", 2],
      ["Work Completion", 3],
      ["Scope", 6],
      ["Design", 5],
      ["Transportation & Unloading", 2],
      ["Basic Facility", 4],
    ]);
    expect(parsed.materials).toHaveLength(8);
  });

  it("is given once to a workspace without templates, and never on top of its own", async () => {
    expect(await db.withTenant(T1, (tx) => seedBlackerQuoteTemplate(tx, T1))).toBe(true);
    expect(await db.withTenant(T1, (tx) => seedBlackerQuoteTemplate(tx, T1))).toBe(false);
    const list = await db.withTenant(T1, (tx) => listQuoteTemplates(tx));
    expect(list).toMatchObject([
      { name: BLACKER_TEMPLATE_NAME, sections: 7, lines: 48, milestones: 3, terms: 9, materials: 8 },
    ]);
    expect(await db.withTenant(T2, (tx) => listQuoteTemplates(tx))).toEqual([]);
  });
});

describe("the reference estimate as a seeded quote", () => {
  it("turns feet into millimetres exactly", () => {
    expect(feetToMillimetres("26")).toBe("7924.800");
    expect(feetToMillimetres("2.75")).toBe("838.200");
    expect(feetToMillimetres("0.75")).toBe("228.600");
    expect(feetToMillimetres("0")).toBe("0.000");
    expect(feetToMillimetres("4.5")).toBe("1371.600");
    expect(() => feetToMillimetres("2.755")).toThrow(/feet/);
    expect(() => feetToMillimetres("two")).toThrow(/feet/);
  });

  it("is given once, as a draft on a sample project, to a workspace that has no quotes", async () => {
    expect(await db.withTenant(T1, (tx) => seedBlackerReferenceQuote(tx, T1))).toBe(true);
    expect(await db.withTenant(T1, (tx) => seedBlackerReferenceQuote(tx, T1))).toBe(false);
    const quotes = await db.withTenant(T1, (tx) => findQuotes(tx));
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatchObject({
      number: "Q-2026-0001",
      title: "Revised Estimate as per design",
      latest: { versionNo: 1, status: "draft", currency: "INR", ...BLACKER_REFERENCE_TOTALS },
    });
    const project = await pool.query("SELECT name FROM app.projects WHERE id=$1", [quotes[0]?.projectId]);
    expect(project.rows).toEqual([{ name: BLACKER_REFERENCE_PROJECT }]);
    const version = await db.withTenant(T1, (tx) => getQuoteVersion(tx, { quoteId: quotes[0]?.id ?? "" }));
    expect(version).toMatchObject({
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      rounding: "unit",
      reference: "216/4",
      planReference: "213/4",
      lengthUnit: "ft",
      areaUnit: "sqft",
      tax: { regime: "in-gst", defaultRate: "18", supplierState: "TN" },
    });
    expect(version?.sections.map((s) => [s.serial, s.title, s.lines.length])).toEqual([
      [1, "Kitchen", 9],
      [2, "Living", 9],
      [3, "Master Bedroom (10*15)", 8],
      [4, "Bedroom-2 (10*14)", 8],
      [5, "Bedroom-3 (10*12)", 8],
      [null, "Miscellaneous", 4],
      [null, "Design and Logistics", 2],
    ]);
    // Stored the way the API stores what is typed: feet as millimetres, rupees as paise, a stated area as typed.
    expect(version?.sections[0]?.lines[0]).toMatchObject({
      description: "Loft",
      kind: "measured",
      widthMm: "7924.800",
      heightMm: "838.200",
      depthMm: "609.600",
      quantity: null,
      unit: "sqft",
      rateMinor: 95000,
      amountMinor: null,
    });
    expect(version?.sections[1]?.lines[0]).toMatchObject({
      description: "Balcony-Seating area",
      quantity: "15",
    });
    expect(version?.sections[1]?.lines[7]).toMatchObject({ description: "Foyer", widthMm: "1371.600" });
    expect(version?.sections[5]?.lines[1]).toMatchObject({
      serial: 8,
      description: "Curtain Rods-SS Rods",
      kind: "lump_sum",
      quantity: "7",
      amountMinor: 795000,
    });
    expect(version?.terms).toHaveLength(9);
    expect(version?.materials).toHaveLength(8);
    expect(version?.schedule.map((m) => m.percent)).toEqual(["60", "30", "10"]);
    // The other workspace was not given anything.
    expect(await db.withTenant(T2, (tx) => findQuotes(tx))).toEqual([]);
  });
});

describe("the starter letterhead", () => {
  it("is given once to a workspace that has none, and never over its own", async () => {
    expect(await db.withTenant(T2, (tx) => seedBlackerLetterhead(tx, T2))).toBe(true);
    expect(await db.withTenant(T2, (tx) => seedBlackerLetterhead(tx, T2))).toBe(false);
    const kept = await pool.query(
      "SELECT value FROM app.tenant_settings WHERE tenant_id=$1 AND key='letterhead'",
      [T2],
    );
    expect(kept.rows).toEqual([{ value: BLACKER_LETTERHEAD }]);
    expect(BLACKER_LETTERHEAD).toMatchObject({ signatoryTitle: "Proprietor", bandColour: "#efe3d5" });
    await pool.query(
      "UPDATE app.tenant_settings SET value='{\"phone\":\"1\"}' WHERE tenant_id=$1 AND key='letterhead'",
      [T2],
    );
    expect(await db.withTenant(T2, (tx) => seedBlackerLetterhead(tx, T2))).toBe(false);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM app.tenant_settings WHERE tenant_id=$1 AND key='letterhead'",
          [T1],
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
  });
});

describe("quote templates", () => {
  const content = quoteTemplateContentSchema.parse({
    sections: [
      { title: "Kitchen", lines: [{ description: "Loft", kind: "measured", unit: "sqft", rate: "950" }] },
    ],
    terms: [{ heading: "Taxes", items: ["GST extra"] }],
  });
  const make = (tenant: string, name: string) =>
    db.withTenant(tenant, (tx) => createQuoteTemplate(tx, { tenantId: tenant, userId: null, name, content }));

  it("are kept under a name that is theirs alone in the workspace, whatever the capitals", async () => {
    const made = await make(T1, "  Kitchen only ");
    expect(made?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await make(T1, "KITCHEN ONLY")).toBeNull();
    expect((await make(T2, "Kitchen only"))?.id).toBeTruthy(); // another workspace may use the name
    const read = await db.withTenant(T1, (tx) => getQuoteTemplate(tx, made?.id ?? ""));
    expect(read).toEqual({ id: made?.id, name: "Kitchen only", content });
    expect((await db.withTenant(T1, (tx) => listQuoteTemplates(tx))).map((t) => t.name)).toEqual([
      BLACKER_TEMPLATE_NAME,
      "Kitchen only",
    ]);
  });

  it("are renamed and removed in their own workspace only", async () => {
    const [, mine] = await db.withTenant(T1, (tx) => listQuoteTemplates(tx));
    const id = mine?.id ?? "";
    expect(await db.withTenant(T2, (tx) => getQuoteTemplate(tx, id))).toBeNull();
    expect(await db.withTenant(T2, (tx) => renameQuoteTemplate(tx, { id, name: "Stolen" }))).toBe("missing");
    expect(await db.withTenant(T2, (tx) => deleteQuoteTemplate(tx, id))).toBe(false);

    expect(
      await db.withTenant(T1, (tx) =>
        renameQuoteTemplate(tx, { id, name: BLACKER_TEMPLATE_NAME.toUpperCase() }),
      ),
    ).toBe("taken");
    expect(await db.withTenant(T1, (tx) => renameQuoteTemplate(tx, { id, name: "kitchen ONLY" }))).toBe(
      "renamed",
    );
    expect(await db.withTenant(T1, (tx) => renameQuoteTemplate(tx, { id, name: "Kitchen and loft" }))).toBe(
      "renamed",
    );
    expect((await db.withTenant(T1, (tx) => getQuoteTemplate(tx, id)))?.name).toBe("Kitchen and loft");
    expect(await db.withTenant(T1, (tx) => deleteQuoteTemplate(tx, id))).toBe(true);
    expect(await db.withTenant(T1, (tx) => getQuoteTemplate(tx, id))).toBeNull();
  });

  it("holds only what a template may hold", async () => {
    await expect(
      db.withTenant(T1, (tx) =>
        createQuoteTemplate(tx, {
          tenantId: T1,
          userId: null,
          name: "Bad",
          content: { sections: [{ title: "", lines: [] }], schedule: [], terms: [], materials: [] },
        }),
      ),
    ).rejects.toThrow();
    // A row that was written by other means and is no longer a template reads as nothing.
    const odd = (
      await pool.query(
        `INSERT INTO app.quote_templates(tenant_id,name,content) VALUES ($1,'Odd','{"sections":"all"}') RETURNING id`,
        [T1],
      )
    ).rows[0].id as string;
    expect(await db.withTenant(T1, (tx) => getQuoteTemplate(tx, odd))).toBeNull();
    expect((await db.withTenant(T1, (tx) => listQuoteTemplates(tx))).find((t) => t.id === odd)).toMatchObject(
      {
        sections: 0,
        lines: 0,
      },
    );
  });
});
