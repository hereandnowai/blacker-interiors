import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "quo-manager@blacker.example";
const EXEC = "quo-exec@blacker.example";
const OTHER_EXEC = "quo-exec2@blacker.example";
const DESIGNER = "quo-designer@blacker.example";
const SUPERVISOR = "quo-supervisor@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let exec = "";
let designer = "";
let projectId = "";
let quoteId = "";

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));

/** A cut of the reference estimate: enough lines to see every kind of figure and warning. */
const content = (over: Record<string, unknown> = {}) => ({
  title: "Revised estimate as per design",
  reference: "216/4",
  planReference: "213/4",
  issueDate: "2026-10-01",
  validUntil: "2026-10-16",
  rounding: "unit",
  schedule: [
    { label: "Main advance", percent: "60" },
    { label: "After dispatch", percent: "30" },
    { label: "On completion", percent: "10" },
  ],
  terms: [
    { heading: "Taxes", items: ["GST 18% EXTRA as applicable."] },
    { heading: "Scope", items: ["Granite , Electrical, civil and plumbing works if any, EXTRA"] },
  ],
  materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
  sections: [
    {
      title: "Kitchen",
      serial: 1,
      lines: [
        {
          description: "Loft",
          kind: "measured",
          width: "26",
          height: "2.75",
          depth: "2",
          unit: "sqft",
          rate: "950",
        },
        {
          description: "Granite-Mid varient",
          kind: "measured",
          width: "35",
          height: "4.5",
          unit: "sqft",
          rate: "750",
        },
        { description: "Civil works", kind: "lump_sum", amount: "150000" },
      ],
    },
    {
      title: "Living",
      serial: 2,
      lines: [
        {
          description: "Balcony-Seating area",
          kind: "measured",
          width: "4",
          height: "2",
          quantity: "15",
          unit: "sqft",
          rate: "1450",
        },
        { description: "Foyer", kind: "measured", width: "4.5", height: "9.5", unit: "sqft", rate: "1350" },
        { description: "Hydraulic COT", kind: "count", quantity: "1", unit: "no", rate: "0" },
      ],
    },
  ],
  ...over,
});

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(OTHER_EXEC, "Ravi Exec", "blacker", "sales_executive");
  designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  await h.addUser(SUPERVISOR, "Sam Supervisor", "blacker", "site_supervisor");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Quo Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Quo 216/4 interiors", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  for (const userId of [exec, designer])
    await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId }).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("quotes", () => {
  it("start on a project as a numbered draft with the workspace's units, tax and today's date", async () => {
    const made = await call("post", `/projects/${projectId}/quotes`, EXEC)
      .send({ title: "Interiors" })
      .expect(201);
    quoteId = made.body.id as string;
    expect(made.body).toMatchObject({ title: "Interiors", projectId, editable: true });
    expect(made.body.number).toMatch(/^Q-\d{4}-\d{4}$/);
    const version = made.body.version;
    expect(version).toMatchObject({
      versionNo: 1,
      status: "draft",
      currency: "INR",
      lengthUnit: "ft",
      areaUnit: "sqft",
      rounding: "unit", // India rounds a bill to the rupee
      placeOfSupply: "TN",
      sections: [],
      schedule: [],
      warnings: [],
    });
    expect(version.totals).toMatchObject({ totalMinor: 0, payableRoundedMinor: 0 });
    expect(version.tax).toMatchObject({ regime: "in-gst", pricesIncludeTax: false, taxMinor: 0 });
    // Valid for fifteen days from the workspace's today.
    const days =
      (Date.parse(version.validUntil as string) - Date.parse(version.issueDate as string)) / 86_400_000;
    expect(days).toBe(15);
    // The next quote gets the next number.
    const second = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
    const n = (number: string): number => Number(number.split("-")[2]);
    expect(n(second.body.number as string)).toBe(n(made.body.number as string) + 1);
    await call("delete", `/quotes/${String(second.body.id)}`, MANAGER).expect(200);
  });

  it("follow the project's access: its team and managers, with the right permission, and nobody else", async () => {
    // On the team but may not write quotes; not on the team; no quote permission at all; another workspace.
    await call("post", `/projects/${projectId}/quotes`, DESIGNER).send({}).expect(403);
    await call("post", `/projects/${projectId}/quotes`, OTHER_EXEC).send({}).expect(404);
    await call("get", `/projects/${projectId}/quotes`, SUPERVISOR).expect(403);
    await call("get", `/projects/${projectId}/quotes`, UAE_ADMIN, "test-interiors").expect(404);
    await h.http().get(`/t/blacker/quotes/${quoteId}`).set("Host", PLATFORM).expect(401);

    const list = await call("get", `/projects/${projectId}/quotes`, DESIGNER).expect(200);
    expect(
      (list.body.items as { id: string; latest: { status: string } }[]).map((q) => [q.id, q.latest.status]),
    ).toEqual([[quoteId, "draft"]]);
    expect((await call("get", `/quotes/${quoteId}`, DESIGNER).expect(200)).body.editable).toBe(false);
    await call("get", `/quotes/${quoteId}`, OTHER_EXEC).expect(404);
    await call("get", `/quotes/${quoteId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("put", `/quotes/${quoteId}`, DESIGNER).send(content()).expect(403);
    await call("put", `/quotes/${quoteId}`, OTHER_EXEC).send(content()).expect(404);
    await call("delete", `/quotes/${quoteId}`, EXEC).expect(403);
  });

  it("are saved as a document and come back with every figure worked out by the engine", async () => {
    const saved = await call("put", `/quotes/${quoteId}`, EXEC).send(content()).expect(200);
    const v = saved.body.version;
    expect(saved.body.title).toBe("Revised estimate as per design");
    expect(v).toMatchObject({
      reference: "216/4",
      planReference: "213/4",
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
    });
    expect(
      (v.sections as { title: string; subtotalMinor: number }[]).map((s) => [s.title, s.subtotalMinor]),
    ).toEqual([
      ["Kitchen", 33605000],
      ["Living", 7946250],
    ]);
    expect(v.sections[0].lines[0]).toMatchObject({
      description: "Loft",
      width: "26",
      height: "2.75",
      depth: "2",
      rate: "950.00",
      measuredQuantity: "71.5",
      quantity: "71.5",
      amountMinor: 6792500,
      taxRate: "18",
    });
    expect(v.sections[1].lines[0]).toMatchObject({
      measuredQuantity: "8",
      quantity: "15",
      statedQuantity: "15",
    });
    expect(v.totals).toMatchObject({
      totalMinor: 41551250,
      roundedMinor: 41551300,
      roundingDifferenceMinor: 50,
      payableMinor: 49030475, // with 18% GST on top
      payableRoundedMinor: 49030500,
    });
    expect(v.tax.groups).toEqual([
      {
        rate: "18",
        taxableMinor: 41551250,
        taxMinor: 7479225,
        components: [
          { name: "CGST", rate: "9", amountMinor: 3739613 },
          { name: "SGST", rate: "9", amountMinor: 3739612 },
        ],
      },
    ]);
    // What is payable, 4,90,305.00, in words the Indian way.
    expect(saved.body.amountInWords).toBe("Four lakh ninety thousand three hundred and five rupees only");
    // What the editor needs to work a preview out the same way: the tax context, the precision and the extra words.
    expect(v.taxContext).toMatchObject({ regime: "in-gst", defaultRate: "18" });
    expect(v.quantityPrecision).toBe(2);
    expect(Array.isArray(saved.body.warningKeywords)).toBe(true);
    expect((v.schedule as { label: string; amountMinor: number }[]).map((m) => m.amountMinor)).toEqual([
      29418300, 14709150, 4903050,
    ]);
    expect((v.warnings as { code: string; at: unknown }[]).map((w) => [w.code, w.at])).toEqual([
      ["area_mismatch", { section: 1, line: 0 }],
      ["zero_amount", { section: 1, line: 2 }],
      ["term_conflict", { section: 0, line: 1 }],
      ["term_conflict", { section: 0, line: 2 }],
      ["reference_mismatch", null],
    ]);
    // Reading it back gives the same document; the list shows the totals kept on the version.
    const again = await call("get", `/quotes/${quoteId}`, DESIGNER).expect(200);
    expect(again.body.version.totals).toEqual(v.totals);
    expect(again.body.version.sections[0].lines.map((l: { id: string }) => l.id)).toEqual(
      v.sections[0].lines.map((l: { id: string }) => l.id),
    );
    const [row] = (await call("get", `/projects/${projectId}/quotes`, EXEC).expect(200)).body.items as {
      latest: Record<string, unknown>;
    }[];
    expect(row?.latest).toMatchObject({
      totalMinor: 41551250,
      payableMinor: 49030500,
      warningCount: 5,
      versionNo: 1,
    });

    // A client in another state: one integrated tax instead of two halves.
    const karnataka = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(content({ placeOfSupply: "KA" }))
      .expect(200);
    expect(karnataka.body.version.placeOfSupply).toBe("KA");
    expect(karnataka.body.version.tax.groups[0].components).toEqual([
      { name: "IGST", rate: "18", amountMinor: 7479225 },
    ]);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='quote' AND entity_id=$1 ORDER BY created_at",
      [quoteId],
    );
    expect(audit.rows.map((r) => r.action as string)).toEqual([
      "POST /projects/:id/quotes",
      "PUT /quotes/:id",
      "PUT /quotes/:id",
    ]);
  });

  it("take discounts, and refuse a document the engine cannot work out, saying which line", async () => {
    const discounted = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(content({ discount: { kind: "percent", value: "5" }, terms: [], planReference: null }))
      .expect(200);
    expect(discounted.body.version.totals).toMatchObject({
      grossMinor: 41551250,
      discountMinor: 2077563, // 5% of 4,15,512.50, to the paisa
      discountPercent: "5",
      totalMinor: 39473687,
    });
    const bad = async (
      over: Record<string, unknown>,
      details: Record<string, unknown>,
      code = "quote_invalid",
    ): Promise<void> => {
      const res = await call("put", `/quotes/${quoteId}`, EXEC).send(content(over)).expect(400);
      expect(res.body.error.code).toBe(code);
      if (code === "quote_invalid") expect(res.body.error.details).toMatchObject(details);
    };
    const one = (line: Record<string, unknown>) => ({
      sections: [{ title: "S", lines: [{ description: "x", ...line }] }],
    });
    await bad(one({ kind: "measured", width: "four", height: "2", rate: "5" }), {}, "validation_failed");
    await bad(one({ kind: "formula", formula: "W +" }), { problem: "invalid_formula", section: 0, line: 0 });
    await bad(one({ kind: "count", quantity: "1", rate: "10.125" }), {
      problem: "too_many_decimals",
      field: "rate",
    });
    await bad(one({ kind: "lump_sum", amount: "1", catalogItemId: "11111111-1111-4111-8111-111111111111" }), {
      problem: "unknown_item",
      field: "catalogItemId",
    });
    await bad({ discount: { kind: "amount", value: "99999999" } }, { problem: "discount_too_large" });
    await bad({ schedule: [{ label: "All", percent: "90" }] }, { problem: "invalid_schedule" });
    await bad(one({ kind: "measured", width: "26.1234", height: "2", rate: "1" }), {}, "validation_failed");
    await bad({ total: "100" }, {}, "validation_failed");
    // Nothing of a refused document was saved.
    expect((await call("get", `/quotes/${quoteId}`, EXEC).expect(200)).body.version.totals.totalMinor).toBe(
      39473687,
    );

    // A draft may be saved before it is finished: an unfinished line counts for nothing, is listed first among the
    // things to check, and keeps the quote from going out.
    const draft = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(
        content({
          terms: [],
          planReference: null,
          sections: [
            {
              title: "Bedroom",
              lines: [
                { description: "Wardrobe", kind: "measured", unit: "sqft", rate: "1500" },
                { description: "Loft", kind: "measured", width: "4", height: "2", unit: "sqft" },
                { description: "Mirror", kind: "count", unit: "no", rate: "500" },
                { description: "Transport", kind: "lump_sum" },
                { description: "Shutter", kind: "formula", rate: "100" },
                {
                  description: "Side table",
                  kind: "measured",
                  width: "2",
                  height: "2",
                  unit: "sqft",
                  rate: "1000",
                },
              ],
            },
          ],
        }),
      )
      .expect(200);
    const lines = draft.body.version.sections[0].lines as { missing: string | null; amountMinor: number }[];
    expect(lines.map((l) => [l.missing, l.amountMinor])).toEqual([
      ["measurements", 0],
      ["rate", 0],
      ["quantity", 0],
      ["amount", 0],
      ["formula", 0],
      [null, 400000],
    ]);
    expect(draft.body.version.totals.totalMinor).toBe(400000);
    expect(
      (draft.body.version.warnings as { code: string; at: unknown; missing?: string }[]).map((w) => [
        w.code,
        w.at,
        w.missing,
      ]),
    ).toEqual([
      ["incomplete_line", { section: 0, line: 0 }, "measurements"],
      ["incomplete_line", { section: 0, line: 1 }, "rate"],
      ["incomplete_line", { section: 0, line: 2 }, "quantity"],
      ["incomplete_line", { section: 0, line: 3 }, "amount"],
      ["incomplete_line", { section: 0, line: 4 }, "formula"],
    ]);
    expect(draft.body.actions).toEqual([]);
    const refused = await call("post", `/quotes/${quoteId}/issue`, EXEC).send({ version: 1 }).expect(409);
    expect(refused.body.error.code).toBe("quote_incomplete");
  });

  it("price lines from the catalogue's cost only for those who may see costs", async () => {
    const item = await h.pool.query(
      `SELECT i.id FROM app.catalog_items i JOIN platform.tenants t ON t.id=i.tenant_id WHERE t.slug='blacker' AND i.code='K-LOFT'`,
    );
    const loftId = item.rows[0].id as string;
    await h.pool.query(
      `UPDATE app.price_list_items SET cost_minor = 90000 WHERE catalog_item_id = $1`, // 900 a sq.ft against 950
      [loftId],
    );
    const withItem = content({
      terms: [],
      planReference: null,
      sections: [
        {
          title: "Kitchen",
          serial: 1,
          lines: [
            {
              description: "Loft",
              kind: "measured",
              width: "26",
              height: "2.75",
              unit: "sqft",
              rate: "950",
              catalogItemId: loftId,
            },
          ],
        },
      ],
    });
    const asExec = await call("put", `/quotes/${quoteId}`, EXEC).send(withItem).expect(200);
    expect(asExec.body.version.sections[0].lines[0].catalogItemId).toBe(loftId);
    expect((asExec.body.version.warnings as { code: string }[]).some((w) => w.code === "low_margin")).toBe(
      false,
    );
    expect(JSON.stringify(asExec.body)).not.toContain("cost");
    // The manager approves quotes, so sees that this line earns 5.26% where 15% is expected.
    const asManager = await call("get", `/quotes/${quoteId}`, MANAGER).expect(200);
    expect(
      (asManager.body.version.warnings as { code: string; at: unknown; marginPercent?: string }[]).filter(
        (w) => w.code === "low_margin",
      ),
    ).toEqual([
      { code: "low_margin", at: { section: 0, line: 0 }, marginPercent: "5.26", limitPercent: "15" },
      { code: "low_margin", at: null, marginPercent: "5.26", limitPercent: "20" },
    ]);
    // The count kept for lists is the same for everyone: without margins.
    const [row] = (await call("get", `/projects/${projectId}/quotes`, MANAGER).expect(200)).body.items as {
      latest: { warningCount: number };
    }[];
    expect(row?.latest.warningCount).toBe(0);
    await h.pool.query(`UPDATE app.price_list_items SET cost_minor = NULL WHERE catalog_item_id = $1`, [
      loftId,
    ]);
  });

  it("can only be removed by a manager, and take their versions with them", async () => {
    await call("delete", `/quotes/${quoteId}`, UAE_ADMIN, "test-interiors").expect(404);
    expect((await call("delete", `/quotes/${quoteId}`, MANAGER).expect(200)).body).toEqual({ id: quoteId });
    await call("get", `/quotes/${quoteId}`, MANAGER).expect(404);
    expect((await call("get", `/projects/${projectId}/quotes`, MANAGER).expect(200)).body.items).toEqual([]);
  });
});
