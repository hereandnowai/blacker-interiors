import { BLACKER_REFERENCE_QUOTE, BLACKER_REFERENCE_TOTALS, BLACKER_TEMPLATE_NAME } from "@designos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "tpl-manager@blacker.example";
const EXEC = "tpl-exec@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let projectId = "";
let templateId = "";
let quoteId = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
interface Line {
  description: string;
  kind: string;
  missing: string | null;
  rate: string | null;
  amountMinor: number;
}
interface Section {
  title: string;
  subtotalMinor: number;
  lines: Line[];
}

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Template Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Template 216/4 interiors", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("quote templates", () => {
  it("start with Blacker's reference estimate as a template, for everyone who reads quotes there", async () => {
    const list = await call("get", "/quote-templates", EXEC).expect(200);
    const starter = (list.body.items as { id: string; name: string }[]).find(
      (t) => t.name === BLACKER_TEMPLATE_NAME,
    );
    expect(starter).toMatchObject({ sections: 7, lines: 48, milestones: 3, terms: 9, materials: 8 });
    templateId = starter?.id ?? "";
    expect(
      (await call("get", "/quote-templates", UAE_ADMIN, "test-interiors").expect(200)).body.items,
    ).toEqual([]);
    const one = await call("get", `/quote-templates/${templateId}`, EXEC).expect(200);
    expect(one.body.name).toBe(BLACKER_TEMPLATE_NAME);
    expect(one.body.content.sections[0].lines[0]).toEqual({
      description: "Loft",
      kind: "measured",
      unit: "sqft",
      rate: "950",
      catalogItemId: null,
    });
    await call("get", `/quote-templates/${templateId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", `/quote-templates/${templateId}?on=yesterday`, EXEC).expect(400);
  });

  it("fill a new quote with rooms and items that wait for their measurements", async () => {
    const made = await call("post", `/projects/${projectId}/quotes`, EXEC)
      .send({ title: "From the template", templateId })
      .expect(201);
    quoteId = made.body.id as string;
    const v = made.body.version;
    const sections = v.sections as Section[];
    expect(sections.map((s) => [s.title, s.lines.length])).toEqual([
      ["Kitchen", 9],
      ["Living", 9],
      ["Master Bedroom", 8],
      ["Bedroom-2", 8],
      ["Bedroom-3", 8],
      ["Miscellaneous", 4],
      ["Design and Logistics", 2],
    ]);
    const lines = sections.flatMap((s) => s.lines);
    // Every measured line waits for its measurements; lump sums and the count are already complete.
    expect(lines.filter((l) => l.kind === "measured").every((l) => l.missing === "measurements")).toBe(true);
    expect(lines.filter((l) => l.kind !== "measured").every((l) => l.missing === null)).toBe(true);
    expect(lines.find((l) => l.description === "Loft")?.rate).toBe("950.00");
    // What can be worked out already is: the lump sums add up to 2,80,450.
    expect(v.totals.totalMinor).toBe(28045000);
    expect((v.schedule as { percent: string }[]).map((m) => m.percent)).toEqual(["60", "30", "10"]);
    expect(v.terms).toHaveLength(9);
    expect(v.materials).toHaveLength(8);
    const codes = (v.warnings as { code: string }[]).map((w) => w.code);
    expect(codes.filter((c) => c === "incomplete_line")).toHaveLength(39);
    expect(made.body.actions).toEqual([]); // not before it is complete
    expect(made.body.title).toBe("From the template");

    await call("post", `/projects/${projectId}/quotes`, EXEC)
      .send({ templateId: "11111111-1111-4111-8111-111111111111" })
      .expect(404);
    // Nothing was started by the refused request.
    expect((await call("get", `/projects/${projectId}/quotes`, EXEC).expect(200)).body.items).toHaveLength(1);
  });

  it("with the measurements of the reference home typed in, give its printed totals and every warning of PRD 12.1", async () => {
    const saved = await call("put", `/quotes/${quoteId}`, EXEC)
      .send({ ...BLACKER_REFERENCE_QUOTE, issueDate: "2026-10-01", validUntil: "2026-10-16" })
      .expect(200);
    const v = saved.body.version;
    expect((v.sections as Section[]).map((s) => s.subtotalMinor)).toEqual([
      57975000, 51176250, 18162500, 22107500, 19247500, 6667500, 5000000,
    ]);
    expect(v.totals).toMatchObject({
      totalMinor: 180336250, // 18,03,362.50
      roundedMinor: 180336300, // 18,03,363
      roundingDifferenceMinor: 50,
    });
    const warnings = (v.warnings as Record<string, unknown>[]).map((w) => {
      const { code, at, ...rest } = w;
      return { code, at, ...rest };
    });
    expect(warnings).toEqual([
      { code: "area_mismatch", at: { section: 1, line: 0 }, measured: "8", stated: "15" },
      { code: "area_mismatch", at: { section: 4, line: 7 }, measured: "16", stated: "8" },
      { code: "zero_amount", at: { section: 2, line: 3 } },
      { code: "serial_gap", at: null, missing: [6] },
      { code: "serial_order", at: null, serial: 12, before: 10 },
      {
        code: "term_conflict",
        at: { section: 0, line: 5 },
        keywords: ["civil", "electrical", "plumbing"],
        term: "Granite , Electrical, civil and plumbing works if any, EXTRA",
      },
      {
        code: "term_conflict",
        at: { section: 0, line: 6 },
        keywords: ["granite"],
        term: "Granite , Electrical, civil and plumbing works if any, EXTRA",
      },
      {
        code: "term_conflict",
        at: { section: 6, line: 1 },
        keywords: ["transport", "unloading"],
        term: "Transportation and unloading will always be customer's scope.",
      },
      { code: "reference_mismatch", at: null, quote: "216/4", plan: "213/4" },
    ]);
    // The seed keeps these three on the quote it gives Blacker: they must be what the engine works out.
    expect({
      totalMinor: v.totals.totalMinor,
      payableMinor: v.totals.payableRoundedMinor,
      warningCount: (v.warnings as unknown[]).length,
    }).toEqual(BLACKER_REFERENCE_TOTALS);
    const [listed] = (
      (await call("get", `/projects/${projectId}/quotes`, EXEC).expect(200)).body.items as {
        id: string;
        latest: Record<string, number>;
      }[]
    ).filter((q) => q.id === quoteId);
    expect(listed?.latest).toMatchObject(BLACKER_REFERENCE_TOTALS);
    // GST on top (CGST and SGST at 9% each), and the whole in words the Indian way.
    expect(v.tax.groups[0].components.map((c: { name: string }) => c.name)).toEqual(["CGST", "SGST"]);
    expect(saved.body.amountInWords).toMatch(/^Twenty-one lakh /);
  });

  it("are made from a quote by someone who keeps templates, without that home's measurements", async () => {
    await call("post", "/quote-templates", EXEC)
      .send({ name: `Reference home ${RUN}`, quoteId })
      .expect(403);
    const made = await call("post", "/quote-templates", MANAGER)
      .send({ name: `Reference home ${RUN}`, quoteId })
      .expect(201);
    expect(made.body).toMatchObject({
      name: `Reference home ${RUN}`,
      sections: 7,
      lines: 48,
      milestones: 3,
      terms: 9,
      materials: 8,
    });
    const mine = made.body.id as string;
    expect(
      (
        await call("post", "/quote-templates", MANAGER)
          .send({ name: `REFERENCE HOME ${RUN}`, quoteId })
          .expect(409)
      ).body.error.code,
    ).toBe("name_taken");
    await call("post", "/quote-templates", MANAGER)
      .send({ name: "x", quoteId: "11111111-1111-4111-8111-111111111111" })
      .expect(404);

    const content = (await call("get", `/quote-templates/${mine}`, EXEC).expect(200)).body.content;
    const lines = (content.sections as { title: string; lines: Record<string, unknown>[] }[]).flatMap(
      (s) => s.lines,
    );
    expect(lines.every((l) => l.width == null && l.height == null && l.depth == null)).toBe(true);
    // A stated area belongs to the home; a count and the number next to a lump sum stay.
    expect(lines.find((l) => l.description === "Falseceiling")).toEqual({
      description: "Falseceiling",
      kind: "measured",
      unit: "sqft",
      rate: "165",
      catalogItemId: null,
    });
    expect(lines.find((l) => l.description === "Hydraulic COT")).toMatchObject({ quantity: "1", rate: "0" });
    expect(lines.find((l) => l.description === "Curtain Rods-SS Rods")).toMatchObject({
      amount: "7950",
      quantity: "7",
      serial: 8,
    });
    expect(content.sections[2].title).toBe("Master Bedroom (10*15)"); // a quote's own title is kept as it is

    // Renamed, then removed; a quote made from it keeps its copy.
    const other = await call("post", `/projects/${projectId}/quotes`, EXEC)
      .send({ templateId: mine })
      .expect(201);
    await call("patch", `/quote-templates/${mine}`, EXEC).send({ name: "Mine" }).expect(403);
    expect(
      (
        await call("patch", `/quote-templates/${mine}`, MANAGER)
          .send({ name: BLACKER_TEMPLATE_NAME })
          .expect(409)
      ).body.error.code,
    ).toBe("name_taken");
    const renamed = await call("patch", `/quote-templates/${mine}`, MANAGER)
      .send({ name: `Whole home ${RUN}` })
      .expect(200);
    expect(renamed.body.name).toBe(`Whole home ${RUN}`);
    await call("patch", `/quote-templates/${mine}`, UAE_ADMIN, "test-interiors")
      .send({ name: "Theirs" })
      .expect(404);
    await call("delete", `/quote-templates/${mine}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("delete", `/quote-templates/${mine}`, EXEC).expect(403);
    expect((await call("delete", `/quote-templates/${mine}`, MANAGER).expect(200)).body).toEqual({
      id: mine,
    });
    await call("get", `/quote-templates/${mine}`, EXEC).expect(404);
    const kept = await call("get", `/quotes/${other.body.id as string}`, EXEC).expect(200);
    expect(kept.body.version.sections).toHaveLength(7);

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='quote_template' AND entity_id=$1 ORDER BY created_at",
      [mine],
    );
    expect(audit.rows.map((r) => (r.action as string).split(" ")[0])).toEqual(["POST", "PATCH", "DELETE"]);
  });

  it("price a line picked from the catalogue at the rate of the day they are used", async () => {
    const tenant = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0]
      .id as string;
    const item = (
      await h.pool.query(
        "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'module','area','sqft') RETURNING id",
        [tenant, `Template shutter ${RUN}`],
      )
    ).rows[0].id as string;
    const price = (
      await h.pool.query(
        `INSERT INTO app.price_list_items(tenant_id,price_list_id,catalog_item_id,sell_minor)
         SELECT $1, l.id, $2, 120000 FROM app.price_lists l WHERE l.tenant_id=$1 AND l.name='Rate card 2026' RETURNING id`,
        [tenant, item],
      )
    ).rows[0].id as string;
    const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
    await call("put", `/quotes/${made.body.id as string}`, EXEC)
      .send({
        sections: [
          {
            title: "Kitchen",
            lines: [
              {
                description: "Shutter",
                kind: "measured",
                width: "4",
                height: "2",
                unit: "sqft",
                rate: "1200",
                catalogItemId: item,
              },
              {
                description: "By hand",
                kind: "measured",
                width: "4",
                height: "2",
                unit: "sqft",
                rate: "700",
              },
            ],
          },
        ],
      })
      .expect(200);
    const template = await call("post", "/quote-templates", MANAGER)
      .send({ name: `Catalogue lines ${RUN}`, quoteId: made.body.id })
      .expect(201);
    const id = template.body.id as string;
    const lines = async () =>
      (await call("get", `/quote-templates/${id}`, EXEC).expect(200)).body.content.sections[0].lines as {
        rate: string;
        catalogItemId: string | null;
      }[];
    expect(await lines()).toMatchObject([
      { rate: "1200", catalogItemId: item },
      { rate: "700", catalogItemId: null },
    ]);

    // The rate card moves: the template follows for the catalogue line, and so does a quote started from it.
    await h.pool.query("UPDATE app.price_list_items SET sell_minor = 135050 WHERE id=$1", [price]);
    expect((await lines()).map((l) => l.rate)).toEqual(["1350.50", "700"]);
    const started = await call("post", `/projects/${projectId}/quotes`, EXEC)
      .send({ templateId: id })
      .expect(201);
    expect(
      (started.body.version.sections[0].lines as { rate: string; catalogItemId: string | null }[]).map(
        (l) => [l.rate, l.catalogItemId],
      ),
    ).toEqual([
      ["1350.50", item],
      ["700.00", null],
    ]);
    // Before the rate card began there is no rate that day: the template's own stands.
    const before = await call("get", `/quote-templates/${id}?on=2020-01-01`, EXEC).expect(200);
    expect(before.body.content.sections[0].lines[0].rate).toBe("1200");

    // The item goes: the line stays as words and figures and forgets where it came from.
    await h.pool.query("DELETE FROM app.catalog_items WHERE id=$1", [item]);
    expect(await lines()).toMatchObject([
      { rate: "1200", catalogItemId: null },
      { rate: "700", catalogItemId: null },
    ]);
    await call("post", `/projects/${projectId}/quotes`, EXEC).send({ templateId: id }).expect(201);
    await call("delete", `/quote-templates/${id}`, MANAGER).expect(200);
  });
});
