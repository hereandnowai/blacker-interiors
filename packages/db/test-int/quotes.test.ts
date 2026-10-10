import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  createQuote,
  deleteQuote,
  findQuotes,
  getQuoteVersion,
  nextQuoteSequence,
  saveQuoteVersion,
  type QuoteHeader,
  type StoredLine,
  type StoredSection,
} from "../src/quotes.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let project = "";
let otherProject = "";
let item = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const header = (over: Partial<QuoteHeader> = {}): QuoteHeader => ({
  issueDate: null,
  validUntil: null,
  rounding: "none",
  tax: { regime: "none" },
  discount: null,
  schedule: [],
  terms: [],
  materials: [],
  reference: null,
  planReference: null,
  notes: null,
  ...over,
});
const line = (over: Partial<StoredLine> = {}): StoredLine => ({
  serial: null,
  description: "Loft",
  kind: "measured",
  widthMm: "7924.800",
  heightMm: "838.200",
  depthMm: "609.600",
  measure: null,
  quantity: null,
  unit: "sqft",
  rateMinor: 95000,
  amountMinor: null,
  formula: null,
  discount: null,
  taxCode: null,
  catalogItemId: null,
  costMinor: null,
  ...over,
});
const start = (tenant: string, projectId: string, number: string) =>
  db.withTenant(tenant, (tx) =>
    createQuote(tx, {
      tenantId: tenant,
      userId: null,
      projectId,
      number,
      title: "Interiors",
      currency: "INR",
      lengthUnit: "ft",
      areaUnit: "sqft",
      header: header({ tax: { regime: "in-gst", defaultRate: "18" }, rounding: "unit" }),
    }),
  );

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `quo-a-${tag}`],
    [T2, `quo-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const projectIn = async (tenant: string): Promise<string> => {
    const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Sangeetha')", [tenant]);
    return one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'216/4 interiors',$2)", [
      tenant,
      client,
    ]);
  };
  project = await projectIn(T1);
  otherProject = await projectIn(T2);
  item = await one(
    "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,'Loft','module','area','sqft')",
    [T1],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("quote numbers", () => {
  it("count up per workspace and year, and never repeat when asked at the same moment", async () => {
    const next = (tenant: string, year: number) =>
      db.withTenant(tenant, (tx) => nextQuoteSequence(tx, tenant, year));
    expect(await next(T1, 2026)).toBe(1);
    expect(await next(T1, 2026)).toBe(2);
    expect(await next(T1, 2027)).toBe(1);
    expect(await next(T2, 2026)).toBe(1);
    const together = await Promise.all(Array.from({ length: 8 }, () => next(T1, 2026)));
    expect([...together].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    await expect(next(T1, 26)).rejects.toThrow(/year/);
  });
});

describe("quotes", () => {
  it("start as an empty draft on a project, with the header they were given", async () => {
    const made = await start(T1, project, "Q-2026-0001");
    const version = await db.withTenant(T1, (tx) => getQuoteVersion(tx, { quoteId: made.quoteId }));
    expect(version).toMatchObject({
      id: made.versionId,
      versionNo: 1,
      status: "draft",
      currency: "INR",
      lengthUnit: "ft",
      areaUnit: "sqft",
      quantityPrecision: 2,
      rounding: "unit",
      tax: { regime: "in-gst", defaultRate: "18" },
      discount: null,
      sections: [],
      totalMinor: 0,
    });
    const [row] = await db.withTenant(T1, (tx) => findQuotes(tx, { projectId: project }));
    expect(row).toMatchObject({
      id: made.quoteId,
      number: "Q-2026-0001",
      title: "Interiors",
      projectId: project,
      latest: { versionNo: 1, status: "draft", currency: "INR", totalMinor: 0, warningCount: 0 },
    });
    // The same number again is refused, whatever its case; another workspace may use it.
    await expect(start(T1, project, "q-2026-0001")).rejects.toThrow();
    await start(T2, otherProject, "Q-2026-0001");
    // A project of another workspace cannot be quoted from here.
    await expect(start(T1, otherProject, "Q-2026-0002")).rejects.toThrow();
  });

  it("are saved as a whole document and read back exactly as stored", async () => {
    const [row] = await db.withTenant(T1, (tx) => findQuotes(tx, { projectId: project }));
    const versionId = row?.latest.id ?? "";
    const sections: StoredSection[] = [
      {
        serial: 1,
        title: "Kitchen",
        discount: { kind: "amount", value: "500" },
        lines: [
          line({ catalogItemId: item, costMinor: 70000, taxCode: "9403" }),
          line({
            description: "Civil works",
            kind: "lump_sum",
            widthMm: null,
            heightMm: null,
            depthMm: null,
            unit: null,
            rateMinor: null,
            amountMinor: 15000000,
          }),
        ],
      },
      {
        serial: null,
        title: "Miscellaneous",
        discount: null,
        lines: [
          line({
            serial: 7,
            description: "Invisible grill",
            widthMm: null,
            heightMm: null,
            depthMm: null,
            quantity: "180",
            rateMinor: 25500,
          }),
          line({
            serial: 8,
            description: "Shutter",
            kind: "formula",
            formula: "(W*H + 2*H*D) * rate",
            measure: null,
            discount: { kind: "percent", value: "7.5" },
          }),
        ],
      },
    ];
    const saved = await db.withTenant(T1, (tx) =>
      saveQuoteVersion(tx, {
        tenantId: T1,
        userId: null,
        versionId,
        title: "Revised estimate",
        header: header({
          issueDate: "2026-10-01",
          validUntil: "2026-10-16",
          rounding: "unit",
          tax: { regime: "none" },
          discount: { kind: "percent", value: "2.5" },
          schedule: [
            { label: "Main advance", percent: "60" },
            { label: "Balance", percent: "40" },
          ],
          terms: [{ heading: "Taxes", items: ["GST 18% EXTRA as applicable."] }],
          materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
          reference: "216/4",
          planReference: "213/4",
          notes: "As per design",
        }),
        sections,
        totals: { totalMinor: 180336250, payableMinor: 180336300, warningCount: 9 },
      }),
    );
    expect(saved).toBe(true);
    const version = await db.withTenant(T1, (tx) => getQuoteVersion(tx, { quoteId: row?.id ?? "" }));
    expect(version).toMatchObject({
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      discount: { kind: "percent", value: "2.5" },
      schedule: [
        { label: "Main advance", percent: "60" },
        { label: "Balance", percent: "40" },
      ],
      terms: [{ heading: "Taxes", items: ["GST 18% EXTRA as applicable."] }],
      materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
      reference: "216/4",
      planReference: "213/4",
      notes: "As per design",
      totalMinor: 180336250,
      payableMinor: 180336300,
      warningCount: 9,
    });
    expect(version?.sections.map((s) => [s.serial, s.title, s.discount, s.lines.length])).toEqual([
      [1, "Kitchen", { kind: "amount", value: "500" }, 2],
      [null, "Miscellaneous", null, 2],
    ]);
    const [loft, civil] = version?.sections[0]?.lines ?? [];
    expect(loft).toMatchObject({
      description: "Loft",
      kind: "measured",
      widthMm: "7924.800",
      heightMm: "838.200",
      depthMm: "609.600",
      quantity: null,
      unit: "sqft",
      rateMinor: 95000,
      catalogItemId: item,
      costMinor: 70000,
      taxCode: "9403",
    });
    expect(civil).toMatchObject({ kind: "lump_sum", widthMm: null, rateMinor: null, amountMinor: 15000000 });
    const [grill, shutter] = version?.sections[1]?.lines ?? [];
    expect(grill).toMatchObject({ serial: 7, quantity: "180" });
    expect(shutter).toMatchObject({
      serial: 8,
      formula: "(W*H + 2*H*D) * rate",
      discount: { kind: "percent", value: "7.5" },
    });
    const [again] = await db.withTenant(T1, (tx) => findQuotes(tx, { id: row?.id ?? "" }));
    expect(again).toMatchObject({
      title: "Revised estimate",
      latest: { totalMinor: 180336250, warningCount: 9 },
    });

    // Saving again replaces the document; it does not add to it.
    await db.withTenant(T1, (tx) =>
      saveQuoteVersion(tx, {
        tenantId: T1,
        userId: null,
        versionId,
        header: header(),
        sections: [{ serial: 1, title: "Only this", discount: null, lines: [line()] }],
        totals: { totalMinor: 6792500, payableMinor: 6792500, warningCount: 0 },
      }),
    );
    const replaced = await db.withTenant(T1, (tx) =>
      getQuoteVersion(tx, { quoteId: row?.id ?? "", versionNo: 1 }),
    );
    expect(replaced?.sections.map((s) => s.title)).toEqual(["Only this"]);
    expect(replaced?.discount).toBeNull();
    expect((await db.withTenant(T1, (tx) => findQuotes(tx, { id: row?.id ?? "" })))[0]?.title).toBe(
      "Revised estimate",
    );
    expect(
      await db.withTenant(T1, (tx) => getQuoteVersion(tx, { quoteId: row?.id ?? "", versionNo: 2 })),
    ).toBeNull();
  });

  it("stay inside their workspace, keep their lines when a catalogue item goes, and hold their project in place", async () => {
    const [row] = await db.withTenant(T1, (tx) => findQuotes(tx, { projectId: project }));
    const id = row?.id ?? "";
    expect(await db.withTenant(T2, (tx) => getQuoteVersion(tx, { quoteId: id }))).toBeNull();
    expect(await db.withTenant(T2, (tx) => findQuotes(tx, { id }))).toEqual([]);
    expect(
      await db.withTenant(T2, (tx) =>
        saveQuoteVersion(tx, {
          tenantId: T2,
          userId: null,
          versionId: row?.latest.id ?? "",
          header: header(),
          sections: [],
          totals: { totalMinor: 0, payableMinor: 0, warningCount: 0 },
        }),
      ),
    ).toBe(false);

    await db.withTenant(T1, (tx) =>
      saveQuoteVersion(tx, {
        tenantId: T1,
        userId: null,
        versionId: row?.latest.id ?? "",
        header: header(),
        sections: [{ serial: 1, title: "Kitchen", discount: null, lines: [line({ catalogItemId: item })] }],
        totals: { totalMinor: 6792500, payableMinor: 6792500, warningCount: 0 },
      }),
    );
    await pool.query("DELETE FROM app.catalog_items WHERE id=$1", [item]);
    const kept = await db.withTenant(T1, (tx) => getQuoteVersion(tx, { quoteId: id }));
    expect(kept?.sections[0]?.lines[0]).toMatchObject({
      description: "Loft",
      catalogItemId: null,
      rateMinor: 95000,
    });

    await expect(pool.query("DELETE FROM app.projects WHERE id=$1", [project])).rejects.toThrow(
      /foreign key/,
    );
    expect(await db.withTenant(T2, (tx) => deleteQuote(tx, id))).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteQuote(tx, id))).toBe(true);
    expect(await db.withTenant(T1, (tx) => findQuotes(tx, { projectId: project }))).toEqual([]);
    const left = await pool.query(
      "SELECT (SELECT count(*)::int FROM app.quote_versions WHERE tenant_id=$1) AS versions, (SELECT count(*)::int FROM app.quote_lines WHERE tenant_id=$1) AS lines",
      [T1],
    );
    expect(left.rows).toEqual([{ versions: 0, lines: 0 }]);
  });
});
