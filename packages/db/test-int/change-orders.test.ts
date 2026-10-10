import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChangeOrderLine, ContractValue } from "@designos/config";
import {
  createChangeOrder,
  deleteChangeOrder,
  findChangeOrders,
  lockContract,
  signChangeOrder,
  updateChangeOrder,
} from "../src/change-orders.js";
import { createDb } from "../src/client.js";
import { findContracts } from "../src/contracts.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let project = "";
let contract = "";
let unsigned = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;

/** Amounts of `taxable` paise at 18%, half central and half state tax. */
const amounts = (taxable: number): ContractValue => ({
  groups: [
    {
      rate: "18",
      taxableMinor: taxable,
      components: [
        { name: "CGST", rate: "9", amountMinor: (taxable * 9) / 100 },
        { name: "SGST", rate: "9", amountMinor: (taxable * 9) / 100 },
      ],
    },
  ],
  taxableMinor: taxable,
  taxMinor: (taxable * 18) / 100,
  roundingMinor: 0,
  totalMinor: (taxable * 118) / 100,
});
const VALUE = amounts(100000); // 1,180.00
const SWING: ChangeOrderLine[] = [{ description: "A swing", amount: "100", effect: "add" }];
const write = (title: string, taxable: number, tenant = T1, contractId = contract) =>
  db.withTenant(tenant, (tx) =>
    createChangeOrder(tx, {
      tenantId: tenant,
      userId: null,
      projectId: project,
      contractId,
      title,
      lines: SWING,
      currency: "INR",
      amounts: amounts(taxable),
    }),
  );
const read = async (id: string, tenant = T1) =>
  (await db.withTenant(tenant, (tx) => findChangeOrders(tx, { id })))[0];

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `co-a-${tag}`],
    [T2, `co-b-${tag}`],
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
  const contractOf = async (number: string, signed: boolean): Promise<string> => {
    const quote = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,$3)", [
      T1,
      project,
      `Q-${number}`,
    ]);
    const version = await one(
      "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit,status) VALUES ($1,$2,1,'INR','ft','sqft','accepted')",
      [T1, quote],
    );
    return one(
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor,status,signed_at,signed_by_name)
       VALUES ($1,$2,$3,$4,$5,'INR',$6::jsonb,118000,$7,$8,$9)`,
      [
        T1,
        project,
        quote,
        version,
        number,
        JSON.stringify(VALUE),
        signed ? "signed" : "draft",
        signed ? new Date() : null,
        signed ? "Sangeetha" : null,
      ],
    );
  };
  contract = await contractOf("C-CO-1", true);
  unsigned = await contractOf("C-CO-2", false);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("change orders", () => {
  let first = "";

  it("are written in draft with the next number of their contract", async () => {
    const made = await write("A swing", 10000);
    first = made.id;
    expect(made.seq).toBe(1);
    expect(await read(first)).toMatchObject({
      seq: 1,
      title: "A swing",
      status: "draft",
      projectId: project,
      contractId: contract,
      contractNumber: "C-CO-1",
      lines: SWING,
      currency: "INR",
      amounts: amounts(10000),
      totalMinor: 11800,
      valueBeforeMinor: null,
      valueAfterMinor: null,
      signedAt: null,
      signedByName: null,
    });
    expect((await write("No loft", -5000)).seq).toBe(2);
    // Another contract counts on its own.
    expect((await write("Elsewhere", 100, T1, unsigned)).seq).toBe(1);
    expect(
      (await db.withTenant(T1, (tx) => findChangeOrders(tx, { contractId: contract }))).map((o) => [
        o.seq,
        o.totalMinor,
      ]),
    ).toEqual([
      [1, 11800],
      [2, -5900],
    ]);
    expect(await db.withTenant(T1, (tx) => findChangeOrders(tx, { projectId: project }))).toHaveLength(3);
  });

  it("cannot be seen or changed from another workspace", async () => {
    expect(await read(first, T2)).toBeUndefined();
    expect(await db.withTenant(T2, (tx) => findChangeOrders(tx, { contractId: contract }))).toEqual([]);
    expect(
      await db.withTenant(T2, (tx) =>
        updateChangeOrder(tx, { id: first, title: "Mine", lines: SWING, amounts: amounts(100) }),
      ),
    ).toBe(false);
    expect(await db.withTenant(T2, (tx) => deleteChangeOrder(tx, first))).toBe(false);
    expect(await db.withTenant(T2, (tx) => lockContract(tx, contract))).toBeNull();
    await expect(write("Theirs", 100, T2)).rejects.toThrow();
  });

  it("are rewritten and removed while in draft; a removed last one gives its number back", async () => {
    const lines: ChangeOrderLine[] = [
      ...SWING,
      { description: "No loft", amount: "20.50", effect: "remove" },
    ];
    expect(
      await db.withTenant(T1, (tx) =>
        updateChangeOrder(tx, { id: first, title: "A swing, no loft", lines, amounts: amounts(8000) }),
      ),
    ).toBe(true);
    expect(await read(first)).toMatchObject({ title: "A swing, no loft", lines, totalMinor: 9440 });
    const [, second] = await db.withTenant(T1, (tx) => findChangeOrders(tx, { contractId: contract }));
    expect(await db.withTenant(T1, (tx) => deleteChangeOrder(tx, second?.id ?? ""))).toBe(true);
    expect(await read(second?.id ?? "")).toBeUndefined();
    expect((await write("Again", 100)).seq).toBe(2);
  });

  it("once signed change the contract's value, and do not change any more", async () => {
    const sign = (id: string, contractId = contract) =>
      db.withTenant(T1, async (tx) => {
        expect(await lockContract(tx, contractId)).not.toBeNull();
        return signChangeOrder(tx, {
          id,
          contractId,
          userId: null,
          signedByName: "Sangeetha R",
          amounts: amounts(8000),
          valueBeforeMinor: 118000,
          value: amounts(108000),
        });
      });
    expect(await sign(first)).toBe(true);
    const signed = await read(first);
    expect(signed).toMatchObject({
      status: "signed",
      signedByName: "Sangeetha R",
      totalMinor: 9440,
      valueBeforeMinor: 118000,
      valueAfterMinor: 127440,
    });
    expect(signed?.signedAt).toBeInstanceOf(Date);
    const [now] = await db.withTenant(T1, (tx) => findContracts(tx, { id: contract }));
    expect(now).toMatchObject({ totalMinor: 127440, value: amounts(108000) });

    // Signed already: nothing happens, and the contract keeps its value.
    expect(await sign(first)).toBe(false);
    expect(
      await db.withTenant(T1, (tx) =>
        updateChangeOrder(tx, { id: first, title: "Later", lines: SWING, amounts: amounts(100) }),
      ),
    ).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteChangeOrder(tx, first))).toBe(false);
    expect((await read(first))?.title).toBe("A swing, no loft");

    // A contract that is not signed has no value to change.
    const [draft] = await db.withTenant(T1, (tx) => findChangeOrders(tx, { contractId: unsigned }));
    expect(await sign(draft?.id ?? "", unsigned)).toBe(false);
    expect((await read(draft?.id ?? ""))?.status).toBe("draft");
    // Nor is a change order signed against a contract that is not its own.
    const [, other] = await db.withTenant(T1, (tx) => findChangeOrders(tx, { contractId: contract }));
    expect(await sign(other?.id ?? "", unsigned)).toBe(false);
  });

  it("keep their contract from being removed", async () => {
    await expect(pool.query("DELETE FROM app.contracts WHERE id=$1", [contract])).rejects.toThrow(
      /foreign key/,
    );
  });
});
