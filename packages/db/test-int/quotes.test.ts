import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  copyQuoteVersion,
  createQuote,
  deleteQuote,
  deleteQuoteVersion,
  expireQuoteVersions,
  findQuotes,
  getQuoteVersion,
  listQuoteVersions,
  moveQuoteVersion,
  nextQuoteSequence,
  saveQuoteVersion,
  supersedeIssuedVersions,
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

describe("the life of a quote", () => {
  const USER = randomUUID();
  const APPROVER = randomUUID();
  let quoteId = "";
  let first = "";
  const totals = { totalMinor: 6792500, payableMinor: 6792500, warningCount: 0 };
  const read = (versionNo?: number) =>
    db.withTenant(T1, (tx) =>
      getQuoteVersion(tx, { quoteId, ...(versionNo === undefined ? {} : { versionNo }) }),
    );

  it("gives every room and line a key that survives saving", async () => {
    const made = await start(T1, project, "Q-2026-0100");
    quoteId = made.quoteId;
    first = made.versionId;
    const save = (sections: StoredSection[]) =>
      db.withTenant(T1, (tx) =>
        saveQuoteVersion(tx, {
          tenantId: T1,
          userId: null,
          versionId: first,
          header: header(),
          sections,
          totals,
        }),
      );
    await save([
      { serial: 1, title: "Kitchen", discount: null, lines: [line(), line({ description: "Wall unit" })] },
    ]);
    const before = await read();
    const room = before?.sections[0];
    const [loft, wall] = room?.lines ?? [];
    expect(room?.lineage).toMatch(/^[0-9a-f-]{36}$/);
    expect(loft?.lineage).toMatch(/^[0-9a-f-]{36}$/);
    expect(loft?.lineage).not.toBe(wall?.lineage);

    // Saved again with the keys it was read with, a line renamed and one added: the old keys stay.
    await save([
      {
        serial: 1,
        title: "Kitchen and dining",
        discount: null,
        lineage: room?.lineage ?? null,
        lines: [
          line({ description: "Wall unit, tall", lineage: wall?.lineage ?? null }),
          line({ description: "Loft", lineage: loft?.lineage ?? null }),
          line({ description: "Base unit" }),
        ],
      },
    ]);
    const after = await read();
    expect(after?.sections[0]?.lineage).toBe(room?.lineage);
    expect(after?.sections[0]?.lines.map((l) => [l.description, l.lineage === wall?.lineage])).toEqual([
      ["Wall unit, tall", true],
      ["Loft", false],
      ["Base unit", false],
    ]);
    expect(after?.sections[0]?.lines[1]?.lineage).toBe(loft?.lineage);
  });

  it("moves a version along only from the states the move starts from, and notes who did it", async () => {
    const move = (tenant: string, o: Omit<Parameters<typeof moveQuoteVersion>[1], "versionId">) =>
      db.withTenant(tenant, (tx) => moveQuoteVersion(tx, { versionId: first, ...o }));
    // Not from draft straight to approved, and not from another workspace.
    expect(await move(T1, { from: ["pending_approval"], to: "approved", userId: APPROVER })).toBe(false);
    expect(await move(T2, { from: ["draft"], to: "pending_approval", userId: USER })).toBe(false);

    expect(await move(T1, { from: ["draft"], to: "pending_approval", userId: USER })).toBe(true);
    expect(await read()).toMatchObject({ status: "pending_approval", submittedBy: USER, decidedBy: null });
    expect(await move(T1, { from: ["draft"], to: "pending_approval", userId: USER })).toBe(false);

    expect(
      await move(T1, { from: ["pending_approval"], to: "draft", userId: APPROVER, note: "Too generous" }),
    ).toBe(true);
    expect(await read()).toMatchObject({
      status: "draft",
      decidedBy: APPROVER,
      decisionNote: "Too generous",
    });

    // Sent again: the earlier decision is cleared.
    await move(T1, { from: ["draft"], to: "pending_approval", userId: USER });
    expect(await read()).toMatchObject({ decidedBy: null, decisionNote: null });
    expect(
      await move(T1, { from: ["pending_approval"], to: "approved", userId: APPROVER, note: "Fine" }),
    ).toBe(true);
    const approved = await read();
    expect(approved).toMatchObject({ status: "approved", decidedBy: APPROVER, decisionNote: "Fine" });
    expect(approved?.decidedAt).toBeInstanceOf(Date);

    await expect(move(T1, { from: ["approved"], to: "issued", userId: USER })).rejects.toThrow(/dates/);
    expect(
      await move(T1, {
        from: ["draft", "approved"],
        to: "issued",
        userId: USER,
        issueDate: "2026-10-10",
        validUntil: "2026-10-25",
      }),
    ).toBe(true);
    const issued = await read();
    expect(issued).toMatchObject({
      status: "issued",
      issuedBy: USER,
      issueDate: "2026-10-10",
      validUntil: "2026-10-25",
      closedAt: null,
    });
    expect(issued?.issuedAt).toBeInstanceOf(Date);
  });

  it("copies a version into the next one as a draft, with the same rooms, lines and keys", async () => {
    const copy = (from: string) =>
      db.withTenant(T1, (tx) =>
        copyQuoteVersion(tx, {
          userId: USER,
          fromVersionId: from,
          issueDate: "2026-10-20",
          validUntil: "2026-11-04",
        }),
      );
    const one_ = await read(1);
    const next = await copy(first);
    expect(next?.versionNo).toBe(2);
    const two = await read();
    expect(two).toMatchObject({
      id: next?.versionId,
      versionNo: 2,
      status: "draft",
      issueDate: "2026-10-20",
      validUntil: "2026-11-04",
      currency: "INR",
      rounding: one_?.rounding,
      tax: one_?.tax,
      totalMinor: one_?.totalMinor,
      submittedBy: null,
      issuedBy: null,
    });
    const shape = (v: typeof two) =>
      v?.sections.map((s) => [
        s.title,
        s.lineage,
        s.lines.map((l) => [l.description, l.rateMinor, l.lineage]),
      ]);
    expect(shape(two)).toEqual(shape(one_));
    expect(two?.sections[0]?.id).not.toBe(one_?.sections[0]?.id);
    // The first version is untouched, and the quote now shows the second.
    expect((await read(1))?.status).toBe("issued");
    const [row] = await db.withTenant(T1, (tx) => findQuotes(tx, { id: quoteId }));
    expect(row?.latest).toMatchObject({ versionNo: 2, status: "draft" });
    expect(
      (await db.withTenant(T1, (tx) => listQuoteVersions(tx, quoteId))).map((v) => [v.versionNo, v.status]),
    ).toEqual([
      [2, "draft"],
      [1, "issued"],
    ]);
    // A second copy of the first version would be a second "version 2": refused. Nothing from another workspace.
    await expect(copy(first)).rejects.toThrow();
    expect(
      await db.withTenant(T2, (tx) =>
        copyQuoteVersion(tx, {
          userId: null,
          fromVersionId: first,
          issueDate: "2026-10-20",
          validUntil: "2026-11-04",
        }),
      ),
    ).toBeNull();

    // Issuing the second replaces the first.
    await db.withTenant(T1, (tx) =>
      moveQuoteVersion(tx, {
        versionId: next?.versionId ?? "",
        from: ["draft"],
        to: "issued",
        userId: USER,
        issueDate: "2026-10-20",
        validUntil: "2026-11-04",
      }),
    );
    expect(
      await db.withTenant(T1, (tx) =>
        supersedeIssuedVersions(tx, { quoteId, exceptVersionId: next?.versionId ?? "" }),
      ),
    ).toBe(1);
    expect((await db.withTenant(T1, (tx) => listQuoteVersions(tx, quoteId))).map((v) => v.status)).toEqual([
      "issued",
      "superseded",
    ]);

    // A draft that is not wanted after all is discarded; the quote shows the version before it again.
    const third = await copy(next?.versionId ?? "");
    expect(third?.versionNo).toBe(3);
    expect(await db.withTenant(T2, (tx) => deleteQuoteVersion(tx, third?.versionId ?? ""))).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteQuoteVersion(tx, third?.versionId ?? ""))).toBe(true);
    expect((await read())?.versionNo).toBe(2);
    const lines = await pool.query(
      "SELECT count(*)::int AS n FROM app.quote_sections WHERE version_id = $1",
      [third?.versionId],
    );
    expect(lines.rows).toEqual([{ n: 0 }]);
  });

  it("expires issued versions the day after their validity ends, in their own workspace only", async () => {
    const other = await start(T2, otherProject, "Q-2026-0101");
    await db.withTenant(T2, (tx) =>
      moveQuoteVersion(tx, {
        versionId: other.versionId,
        from: ["draft"],
        to: "issued",
        userId: null,
        issueDate: "2026-09-01",
        validUntil: "2026-09-16",
      }),
    );
    const expire = (tenant: string, today: string) =>
      db.withTenant(tenant, (tx) => expireQuoteVersions(tx, today));
    // Still valid on its last day.
    expect(await expire(T1, "2026-11-04")).toEqual([]);
    const gone = await expire(T1, "2026-11-05");
    expect(gone).toEqual([
      { versionId: expect.any(String), quoteId, versionNo: 2, validUntil: "2026-11-04" },
    ]);
    expect(await read()).toMatchObject({ status: "expired", closedBy: null });
    expect((await read())?.closedAt).toBeInstanceOf(Date);
    expect(await expire(T1, "2026-11-06")).toEqual([]); // once
    // The other workspace's quote was not touched by this sweep.
    const theirs = await db.withTenant(T2, (tx) => getQuoteVersion(tx, { quoteId: other.quoteId }));
    expect(theirs?.status).toBe("issued");
    await expect(expire(T1, "tomorrow")).rejects.toThrow(/date/);
  });
});
