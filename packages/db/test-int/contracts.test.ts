import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContractSchedule, ContractValue } from "@designos/config";
import { createDb } from "../src/client.js";
import {
  createContract,
  deleteContract,
  findContracts,
  moveContract,
  nextContractSequence,
  updateContract,
} from "../src/contracts.js";
import { nextQuoteSequence } from "../src/quotes.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let project = "";
let quote = "";
let version = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;

/** 1,000.00 at 18% in one state: 90.00 of central and 90.00 of state tax; 60 and 40 percent. */
const VALUE: ContractValue = {
  groups: [
    {
      rate: "18",
      taxableMinor: 100000,
      components: [
        { name: "CGST", rate: "9", amountMinor: 9000 },
        { name: "SGST", rate: "9", amountMinor: 9000 },
      ],
    },
  ],
  taxableMinor: 100000,
  taxMinor: 18000,
  roundingMinor: 0,
  totalMinor: 118000,
};
const SCHEDULE: ContractSchedule = [
  { label: "Advance", percent: "60", amountMinor: 70800 },
  { label: "On handover", percent: "40", amountMinor: 47200 },
];
const make = (number: string, tenant = T1) =>
  db.withTenant(tenant, (tx) =>
    createContract(tx, {
      tenantId: tenant,
      userId: null,
      projectId: project,
      quoteId: quote,
      quoteVersionId: version,
      number,
      title: "Interiors for 216/4",
      currency: "INR",
      value: VALUE,
      schedule: SCHEDULE,
    }),
  );
const read = async (id: string, tenant = T1) =>
  (await db.withTenant(tenant, (tx) => findContracts(tx, { id })))[0] ?? null;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `con-a-${tag}`],
    [T2, `con-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Sangeetha')", [T1]);
  project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'216/4',$2)", [
    T1,
    client,
  ]);
  quote = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,'Q-CON-1')", [
    T1,
    project,
  ]);
  version = await one(
    "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit,status) VALUES ($1,$2,1,'INR','ft','sqft','accepted')",
    [T1, quote],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("contract numbers", () => {
  it("count up per workspace and year, apart from the quotes' numbers", async () => {
    const next = (tenant: string, year: number) =>
      db.withTenant(tenant, (tx) => nextContractSequence(tx, tenant, year));
    expect(await next(T1, 2026)).toBe(1);
    expect(await db.withTenant(T1, (tx) => nextQuoteSequence(tx, T1, 2026))).toBe(1);
    expect(await next(T1, 2026)).toBe(2);
    expect(await next(T1, 2027)).toBe(1);
    expect(await next(T2, 2026)).toBe(1);
    const together = await Promise.all(Array.from({ length: 6 }, () => next(T1, 2026)));
    expect([...together].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8]);
    await expect(next(T1, 26)).rejects.toThrow(/year/);
  });
});

describe("contracts", () => {
  let id = "";

  it("are made in draft from a version of a quote, with what was agreed", async () => {
    const made = await make("C-2026-0001");
    expect(made).not.toBeNull();
    id = made?.id ?? "";
    expect(await read(id)).toMatchObject({
      number: "C-2026-0001",
      title: "Interiors for 216/4",
      status: "draft",
      projectId: project,
      quoteId: quote,
      quoteNumber: "Q-CON-1",
      quoteVersionId: version,
      quoteVersionNo: 1,
      currency: "INR",
      value: VALUE,
      totalMinor: 118000,
      schedule: SCHEDULE,
      retentionPercent: "0.00",
      sentAt: null,
      signedAt: null,
      cancelledAt: null,
    });
    expect(await db.withTenant(T1, (tx) => findContracts(tx, { projectId: project }))).toHaveLength(1);
    expect(await db.withTenant(T1, (tx) => findContracts(tx, { quoteId: quote }))).toHaveLength(1);
  });

  it("are one in force per quote", async () => {
    expect(await make("C-2026-0002")).toBeNull();
  });

  it("refuse a value that is not one", async () => {
    await expect(
      db.withTenant(T1, (tx) =>
        createContract(tx, {
          tenantId: T1,
          userId: null,
          projectId: project,
          quoteId: quote,
          quoteVersionId: version,
          number: "C-2026-0003",
          title: null,
          currency: "INR",
          value: { ...VALUE, groups: [] },
          schedule: SCHEDULE,
        }),
      ),
    ).rejects.toThrow();
  });

  it("cannot be seen or changed from another workspace", async () => {
    expect(await read(id, T2)).toBeNull();
    expect(await db.withTenant(T2, (tx) => findContracts(tx, { projectId: project }))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => updateContract(tx, id, { title: "Theirs" }))).toBe(false);
    expect(
      await db.withTenant(T2, (tx) => moveContract(tx, { id, from: ["draft"], to: "sent", userId: null })),
    ).toBe(false);
    expect(await db.withTenant(T2, (tx) => deleteContract(tx, id))).toBe(false);
    expect((await read(id))?.title).toBe("Interiors for 216/4");
  });

  it("can be changed while in draft, and not after", async () => {
    expect(
      await db.withTenant(T1, (tx) => updateContract(tx, id, { title: null, retentionPercent: "5" })),
    ).toBe(true);
    expect(await read(id)).toMatchObject({ title: null, retentionPercent: "5.00" });
    expect(await db.withTenant(T1, (tx) => updateContract(tx, id, {}))).toBe(true);
    expect(
      await db.withTenant(T1, (tx) => moveContract(tx, { id, from: ["draft"], to: "sent", userId: null })),
    ).toBe(true);
    const sent = await read(id);
    expect(sent?.status).toBe("sent");
    expect(sent?.sentAt).toBeInstanceOf(Date);
    expect(await db.withTenant(T1, (tx) => updateContract(tx, id, { title: "Late" }))).toBe(false);
    expect(await db.withTenant(T1, (tx) => updateContract(tx, id, {}))).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteContract(tx, id))).toBe(false);
  });

  it("move only from the states a step starts in, and keep who signed and when", async () => {
    // Already sent: sending it again finds nothing to move.
    expect(
      await db.withTenant(T1, (tx) => moveContract(tx, { id, from: ["draft"], to: "sent", userId: null })),
    ).toBe(false);
    await expect(
      db.withTenant(T1, (tx) => moveContract(tx, { id, from: ["sent"], to: "signed", userId: null })),
    ).rejects.toThrow(/who signed/);
    const signedAt = new Date("2026-10-09T06:30:00.000Z");
    expect(
      await db.withTenant(T1, (tx) =>
        moveContract(tx, {
          id,
          from: ["draft", "sent"],
          to: "signed",
          userId: null,
          signedByName: "Sangeetha R",
          signedAt,
        }),
      ),
    ).toBe(true);
    const signed = await read(id);
    expect(signed).toMatchObject({ status: "signed", signedByName: "Sangeetha R" });
    expect(signed?.signedAt?.toISOString()).toBe(signedAt.toISOString());
    // The quote still has its contract: another cannot be made beside it.
    expect(await make("C-2026-0004")).toBeNull();
  });

  it("carry their wording, which is filled in for good the first time they go out", async () => {
    const wordedQuote = await one(
      "INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,'Q-CON-3')",
      [T1, project],
    );
    const wordedVersion = await one(
      "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit,status) VALUES ($1,$2,1,'INR','ft','sqft','accepted')",
      [T1, wordedQuote],
    );
    const written = { sections: [{ heading: "Parties", clauses: ["With {{client.name}}."] }] };
    const made = await db.withTenant(T1, (tx) =>
      createContract(tx, {
        tenantId: T1,
        userId: null,
        projectId: project,
        quoteId: wordedQuote,
        quoteVersionId: wordedVersion,
        number: "C-2026-0010",
        title: null,
        currency: "INR",
        value: VALUE,
        schedule: [],
        document: written,
      }),
    );
    const worded = made?.id ?? "";
    expect(await read(worded)).toMatchObject({ document: written, mergedAt: null });
    // Without a wording a contract has an empty one.
    expect((await read(id))?.document).toEqual({ sections: [] });

    const rewritten = { sections: [{ heading: "Parties", clauses: ["With {{client.name}}, the Client."] }] };
    expect(await db.withTenant(T1, (tx) => updateContract(tx, worded, { document: rewritten }))).toBe(true);
    expect((await read(worded))?.document).toEqual(rewritten);
    await expect(
      db.withTenant(T1, (tx) =>
        updateContract(tx, worded, { document: { sections: [{ heading: "", clauses: [] }] } }),
      ),
    ).rejects.toThrow();

    const sentWith = { sections: [{ heading: "Parties", clauses: ["With Sangeetha, the Client."] }] };
    expect(
      await db.withTenant(T1, (tx) =>
        moveContract(tx, { id: worded, from: ["draft"], to: "sent", userId: null, merged: sentWith }),
      ),
    ).toBe(true);
    const sent = await read(worded);
    expect(sent?.document).toEqual(sentWith);
    expect(sent?.mergedAt).toBeInstanceOf(Date);
    // Signing later keeps the wording the contract was sent with, and the moment it was filled in.
    expect(
      await db.withTenant(T1, (tx) =>
        moveContract(tx, {
          id: worded,
          from: ["draft", "sent"],
          to: "signed",
          userId: null,
          signedByName: "Sangeetha R",
          merged: { sections: [{ heading: "Parties", clauses: ["With someone else."] }] },
        }),
      ),
    ).toBe(true);
    const signed = await read(worded);
    expect(signed?.document).toEqual(sentWith);
    expect(signed?.mergedAt?.toISOString()).toBe(sent?.mergedAt?.toISOString());
  });

  it("make room for another when cancelled, and a draft can be removed", async () => {
    const otherQuote = await one(
      "INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,'Q-CON-2')",
      [T1, project],
    );
    const otherVersion = await one(
      "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit,status) VALUES ($1,$2,1,'INR','ft','sqft','accepted')",
      [T1, otherQuote],
    );
    const again = (number: string) =>
      db.withTenant(T1, (tx) =>
        createContract(tx, {
          tenantId: T1,
          userId: null,
          projectId: project,
          quoteId: otherQuote,
          quoteVersionId: otherVersion,
          number,
          title: null,
          currency: "INR",
          value: VALUE,
          schedule: [],
        }),
      );
    const first = await again("C-2026-0005");
    expect(first).not.toBeNull();
    expect(
      await db.withTenant(T1, (tx) =>
        moveContract(tx, {
          id: first?.id ?? "",
          from: ["draft", "sent"],
          to: "cancelled",
          userId: null,
          reason: "The client changed the scope",
        }),
      ),
    ).toBe(true);
    expect(await read(first?.id ?? "")).toMatchObject({
      status: "cancelled",
      cancelReason: "The client changed the scope",
    });
    const second = await again("C-2026-0006");
    expect(second).not.toBeNull();
    expect(await db.withTenant(T1, (tx) => findContracts(tx, { quoteId: otherQuote }))).toHaveLength(2);
    expect(await db.withTenant(T1, (tx) => deleteContract(tx, second?.id ?? ""))).toBe(true);
    expect(await read(second?.id ?? "")).toBeNull();
  });

  it("keep their quote from being removed", async () => {
    await expect(pool.query("DELETE FROM app.quotes WHERE id=$1", [quote])).rejects.toThrow(/foreign key/);
  });
});
