import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContractDocumentContent } from "@designos/config";
import { createDb } from "../src/client.js";
import {
  createContractClause,
  createContractTemplate,
  deleteContractClause,
  deleteContractTemplate,
  findContractClauses,
  findContractTemplates,
  updateContractClause,
  updateContractTemplate,
} from "../src/contract-templates.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

const WORDING: ContractDocumentContent = {
  sections: [
    { heading: "Parties", clauses: ["Between {{workspace.name}} and {{client.name}}."] },
    { heading: "Price", clauses: ["{{contract.total}} ({{contract.total_words}})."] },
  ],
};
const keep = (name: string, tenant = T1, isDefault?: boolean) =>
  db.withTenant(tenant, (tx) =>
    createContractTemplate(tx, {
      tenantId: tenant,
      userId: null,
      name,
      content: WORDING,
      ...(isDefault === undefined ? {} : { isDefault }),
    }),
  );
const list = (tenant = T1) => db.withTenant(tenant, (tx) => findContractTemplates(tx));
const names = async (tenant = T1) => (await list(tenant)).map((t) => `${t.name}${t.isDefault ? " *" : ""}`);

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `word-a-${tag}`],
    [T2, `word-b-${tag}`],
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

describe("contract templates", () => {
  let standard = "";
  let villa = "";

  it("are kept under a name; the first is the default", async () => {
    standard = (await keep("Standard works"))?.id ?? "";
    expect(standard).not.toBe("");
    villa = (await keep("Villa works"))?.id ?? "";
    expect(await names()).toEqual(["Standard works *", "Villa works"]);
    expect((await list())[0]?.content).toEqual(WORDING);
    // One name once, whatever the capitals.
    expect(await keep("standard WORKS")).toBeNull();
    expect(await db.withTenant(T1, (tx) => findContractTemplates(tx, { onlyDefault: true }))).toMatchObject([
      { id: standard },
    ]);
  });

  it("have one default, which moves and is never just taken away", async () => {
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractTemplate(tx, { id: villa, name: "Villa works", content: WORDING, isDefault: true }),
      ),
    ).toBe("saved");
    expect(await names()).toEqual(["Villa works *", "Standard works"]);
    // Saving without the mark leaves the default where it is.
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractTemplate(tx, {
          id: villa,
          name: "Villas",
          content: { sections: [] },
          isDefault: false,
        }),
      ),
    ).toBe("saved");
    expect(await names()).toEqual(["Villas *", "Standard works"]);
    expect((await db.withTenant(T1, (tx) => findContractTemplates(tx, { id: villa })))[0]?.content).toEqual({
      sections: [],
    });
    const third = await keep("Apartments", T1, true);
    expect(await names()).toEqual(["Apartments *", "Standard works", "Villas"]);
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractTemplate(tx, { id: third?.id ?? "", name: "Villas", content: WORDING }),
      ),
    ).toBe("taken");
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractTemplate(tx, { id: randomUUID(), name: "Nobody", content: WORDING }),
      ),
    ).toBe("missing");
    // Removing the default hands the mark to the first of the others.
    expect(await db.withTenant(T1, (tx) => deleteContractTemplate(tx, third?.id ?? ""))).toBe(true);
    expect(await names()).toEqual(["Standard works *", "Villas"]);
    expect(await db.withTenant(T1, (tx) => deleteContractTemplate(tx, third?.id ?? ""))).toBe(false);
  });

  it("belong to one workspace", async () => {
    expect(await names(T2)).toEqual([]);
    expect(await db.withTenant(T2, (tx) => findContractTemplates(tx, { id: standard }))).toEqual([]);
    expect(
      await db.withTenant(T2, (tx) =>
        updateContractTemplate(tx, { id: standard, name: "Theirs", content: WORDING, isDefault: true }),
      ),
    ).toBe("missing");
    expect(await db.withTenant(T2, (tx) => deleteContractTemplate(tx, standard))).toBe(false);
    // The same name in another workspace is another template, and its first is its default.
    expect(await keep("Standard works", T2)).not.toBeNull();
    expect(await names(T2)).toEqual(["Standard works *"]);
    expect(await names()).toEqual(["Standard works *", "Villas"]);
  });

  it("read as empty when what is kept is no longer a wording", async () => {
    const odd = (
      await pool.query(
        `INSERT INTO app.contract_templates(tenant_id,name,content) VALUES ($1,'Odd','{"sections":"all"}') RETURNING id`,
        [T1],
      )
    ).rows[0].id as string;
    expect((await db.withTenant(T1, (tx) => findContractTemplates(tx, { id: odd })))[0]?.content).toEqual({
      sections: [],
    });
  });
});

describe("the clause library", () => {
  const clauses = (tenant = T1) => db.withTenant(tenant, (tx) => findContractClauses(tx));

  it("keeps clauses by title, changes and removes them", async () => {
    const add = (title: string, body: string, tenant = T1) =>
      db.withTenant(tenant, (tx) =>
        createContractClause(tx, { tenantId: tenant, userId: null, title, body }),
      );
    const warranty = await add(" Warranty ", " One year from handover. ");
    const delay = await add("Delays", "Time lost to changes is added to the schedule.");
    expect(await add("warranty", "Again")).toBeNull();
    expect((await clauses()).map((c) => [c.title, c.body])).toEqual([
      ["Delays", "Time lost to changes is added to the schedule."],
      ["Warranty", "One year from handover."],
    ]);
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractClause(tx, { id: warranty?.id ?? "", title: "Delays", body: "x" }),
      ),
    ).toBe("taken");
    expect(
      await db.withTenant(T1, (tx) =>
        updateContractClause(tx, { id: warranty?.id ?? "", title: "Warranty", body: "Two years." }),
      ),
    ).toBe("saved");
    expect(
      (await db.withTenant(T1, (tx) => findContractClauses(tx, { id: warranty?.id ?? "" })))[0]?.body,
    ).toBe("Two years.");

    // Another workspace sees none of it and changes none of it.
    expect(await clauses(T2)).toEqual([]);
    expect(
      await db.withTenant(T2, (tx) =>
        updateContractClause(tx, { id: delay?.id ?? "", title: "Theirs", body: "x" }),
      ),
    ).toBe("missing");
    expect(await db.withTenant(T2, (tx) => deleteContractClause(tx, delay?.id ?? ""))).toBe(false);
    expect(await add("Warranty", "Theirs", T2)).not.toBeNull();

    expect(await db.withTenant(T1, (tx) => deleteContractClause(tx, delay?.id ?? ""))).toBe(true);
    expect((await clauses()).map((c) => c.title)).toEqual(["Warranty"]);
  });
});
