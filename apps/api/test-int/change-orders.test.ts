import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "co-manager@blacker.example";
const ACCOUNTS = "co-accounts@blacker.example";
const EXEC = "co-exec@blacker.example";
const OUTSIDER = "co-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const store = createMemoryStore();
/** Stands in for the worker's queue. */
const queued: { name: string; data: Record<string, unknown> }[] = [];
const queue: JobQueue = {
  enqueue: (name, data) => {
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
let projectId = "";
let contractId = "";
let first = "";

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const SWING = { title: "A swing", lines: [{ description: "A swing", amount: "100", effect: "add" }] };
interface Line {
  index: number;
  label: string;
  percent: string | null;
  amountMinor: number;
  open: boolean;
}
const lines = async (id = contractId): Promise<Line[]> =>
  (await call("get", `/contracts/${id}/invoices`, ACCOUNTS).expect(200)).body.milestones as Line[];
const raise = (milestone: number, id = contractId) =>
  call("post", `/contracts/${id}/invoices`, ACCOUNTS).send({ milestone, kind: "tax_invoice" });
const issue = async (milestone: number): Promise<string> => {
  const made = await raise(milestone).expect(201);
  await call("post", `/invoices/${made.body.id as string}/issue`, ACCOUNTS)
    .send({})
    .expect(200);
  return made.body.id as string;
};

/** A contract of 1,180.00 (1,000.00 and 18% tax) in two parts, 60 and 40, from an accepted quote. */
async function contract(sign: boolean): Promise<string> {
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: day(0),
      validUntil: day(15),
      rounding: "none",
      schedule: [
        { label: "Advance", percent: "60" },
        { label: "On handover", percent: "40" },
      ],
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "1000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const made = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
  if (sign)
    await call("post", `/contracts/${made.body.id as string}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
  return made.body.id as string;
}

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Change Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Change 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
  contractId = await contract(true);
});

afterAll(async () => {
  await h.close();
});

describe("change orders", () => {
  it("are written for a signed contract, by those who write contracts, with lines that are amounts", async () => {
    const unsigned = await contract(false);
    expect(
      (await call("post", `/contracts/${unsigned}/change-orders`, MANAGER).send(SWING).expect(409)).body.error
        .code,
    ).toBe("contract_not_signed");
    expect((await call("get", `/contracts/${unsigned}/change-orders`, MANAGER).expect(200)).body).toEqual({
      items: [],
      canAdd: false,
    });

    const write = (body: unknown, email = MANAGER) =>
      call("post", `/contracts/${contractId}/change-orders`, email).send(body as object);
    await write(SWING, ACCOUNTS).expect(403);
    await write({ title: "Nothing", lines: [] }).expect(400);
    await write({ title: "", lines: SWING.lines }).expect(400);
    await write({ ...SWING, lines: [{ description: "Swing", amount: "100", effect: "swap" }] }).expect(400);
    await write({ ...SWING, lines: [{ description: "Swing", amount: "-100", effect: "add" }] }).expect(400);
    const decimals = await write({
      ...SWING,
      lines: [...SWING.lines, { description: "Hinges", amount: "12.345", effect: "add" }],
    }).expect(400);
    expect(decimals.body.error).toMatchObject({
      code: "change_order_invalid",
      details: { problem: "too_many_decimals", line: 1 },
    });
    const nothing = await write({
      ...SWING,
      lines: [{ description: "Swing", amount: "0.00", effect: "add" }],
    }).expect(400);
    expect(nothing.body.error.details).toEqual({ problem: "amount_invalid", line: 0 });

    const made = await write(SWING).expect(201);
    first = made.body.id as string;
    expect(made.body).toMatchObject({
      number: "CO-1",
      title: "A swing",
      status: "draft",
      projectId,
      contractId,
      currency: "INR",
      lines: SWING.lines,
      // Taxed as the contract's quote is: 100.00 and 9.00 + 9.00.
      amounts: {
        groups: [
          {
            rate: "18",
            taxableMinor: 10000,
            components: [
              { name: "CGST", rate: "9", amountMinor: 900 },
              { name: "SGST", rate: "9", amountMinor: 900 },
            ],
          },
        ],
        taxableMinor: 10000,
        taxMinor: 1800,
        roundingMinor: 0,
        totalMinor: 11800,
      },
      totalMinor: 11800,
      valueBeforeMinor: 118000,
      valueAfterMinor: 129800,
      actions: ["edit", "delete", "sign"],
    });
    expect(made.body.history).toMatchObject({
      createdBy: "Mani Manager",
      signedAt: null,
      signedByName: null,
    });
    // Nothing has changed yet: the contract is worth what it was, and its lines are as planned.
    expect((await call("get", `/contracts/${contractId}`, MANAGER).expect(200)).body.totalMinor).toBe(118000);
    expect(await lines()).toEqual([
      { index: 0, label: "Advance", percent: "60", amountMinor: 70800, open: true },
      { index: 1, label: "On handover", percent: "40", amountMinor: 47200, open: true },
    ]);

    // Someone on the project who writes contracts but does not approve them; someone who only reads.
    const exec = await call("get", `/contracts/${contractId}/change-orders`, EXEC).expect(200);
    expect(exec.body.canAdd).toBe(true);
    expect(exec.body.items[0].actions).toEqual(["edit", "delete"]);
    const accounts = await call("get", `/change-orders/${first}`, ACCOUNTS).expect(200);
    expect(accounts.body.actions).toEqual([]);
    await call("get", `/contracts/${contractId}/change-orders`, OUTSIDER).expect(404);
    await call("get", `/change-orders/${first}`, OUTSIDER).expect(404);
    await call("get", `/change-orders/${first}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("put", `/change-orders/${first}`, UAE_ADMIN, "test-interiors").send(SWING).expect(404);
  });

  it("are rewritten and removed while in draft", async () => {
    const changed = await call("put", `/change-orders/${first}`, EXEC)
      .send({
        title: "A swing, no loft",
        lines: [...SWING.lines, { description: "The loft is left out", amount: "20.50", effect: "remove" }],
      })
      .expect(200);
    // 100.00 added and 20.50 taken off: 79.50, and the tax on each side netted figure by figure.
    expect(changed.body).toMatchObject({
      title: "A swing, no loft",
      totalMinor: 9381,
      valueAfterMinor: 127381,
      amounts: { taxableMinor: 7950, taxMinor: 1431 },
    });
    await call("put", `/change-orders/${first}`, ACCOUNTS).send(SWING).expect(403);
    const second = await call("post", `/contracts/${contractId}/change-orders`, MANAGER)
      .send({ title: "By mistake", lines: SWING.lines })
      .expect(201);
    expect(second.body.number).toBe("CO-2");
    await call("delete", `/change-orders/${second.body.id as string}`, ACCOUNTS).expect(403);
    await call("delete", `/change-orders/${second.body.id as string}`, MANAGER).expect(200);
    await call("get", `/change-orders/${second.body.id as string}`, MANAGER).expect(404);
    await call("delete", `/change-orders/${second.body.id as string}`, MANAGER).expect(404);
  });

  it("change the contract's value once the client has agreed, and what is still to be invoiced follows", async () => {
    // The advance is invoiced before the change: it stays as it is.
    await issue(0);
    const sign = (id: string, email: string, body: object = { signedByName: "Sangeetha R" }) =>
      call("post", `/change-orders/${id}/sign`, email).send(body);
    await sign(first, EXEC).expect(403);
    await sign(first, MANAGER, {}).expect(400);
    expect(
      (await sign(first, MANAGER, { signedByName: "Sangeetha R", signedOn: day(3) }).expect(409)).body.error
        .code,
    ).toBe("signed_in_future");
    const signed = await sign(first, MANAGER).expect(200);
    expect(signed.body).toMatchObject({
      status: "signed",
      totalMinor: 9381,
      valueBeforeMinor: 118000,
      valueAfterMinor: 127381,
      actions: [],
    });
    expect(signed.body.history).toMatchObject({
      signedByName: "Sangeetha R",
      signedRecordedBy: "Mani Manager",
    });
    expect(signed.body.history.signedAt).not.toBeNull();

    const now = await call("get", `/contracts/${contractId}`, MANAGER).expect(200);
    expect(now.body.totalMinor).toBe(127381);
    // The advance keeps its 708.00; the rest of the new value is on the line that is left.
    expect(await lines()).toEqual([
      { index: 0, label: "Advance", percent: "60", amountMinor: 70800, open: false },
      { index: 1, label: "On handover", percent: "40", amountMinor: 56581, open: true },
    ]);
    const rest = await raise(1).expect(201);
    expect(rest.body).toMatchObject({ label: "On handover", totalMinor: 56581 });
    // Everything invoiced, old and new, is the new value, tax by tax.
    const advance = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body
      .items[0] as { id: string };
    const tax = (body: { amounts: { groups: { components: { name: string; amountMinor: number }[] }[] } }) =>
      Object.fromEntries(
        body.amounts.groups.flatMap((g) => g.components).map((c) => [c.name, c.amountMinor]),
      ) as Record<string, number>;
    const a = tax((await call("get", `/invoices/${advance.id}`, ACCOUNTS).expect(200)).body);
    const r = tax(rest.body);
    const whole = tax({ amounts: now.body.value });
    expect((a.CGST ?? 0) + (r.CGST ?? 0)).toBe(whole.CGST);
    expect((a.SGST ?? 0) + (r.SGST ?? 0)).toBe(whole.SGST);
    expect((await call("get", `/contracts/${contractId}/money`, ACCOUNTS).expect(200)).body).toMatchObject({
      valueMinor: 127381,
      invoicedMinor: 70800,
      toInvoiceMinor: 56581,
    });

    // Signed is signed: it is not rewritten, removed or signed again.
    for (const refused of [
      await call("put", `/change-orders/${first}`, MANAGER).send(SWING).expect(409),
      await call("delete", `/change-orders/${first}`, MANAGER).expect(409),
      await sign(first, MANAGER).expect(409),
    ])
      expect(refused.body.error.code).toBe("change_order_wrong_state");
    expect((await call("get", `/contracts/${contractId}`, MANAGER).expect(200)).body.totalMinor).toBe(127381);

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='change_order' AND entity_id=$1 ORDER BY created_at",
      [first],
    );
    expect(audit.rows.map((row: { action: string }) => row.action)).toEqual([
      "POST /contracts/:id/change-orders",
      "PUT /change-orders/:id",
      "POST /change-orders/:id/sign",
    ]);
  });

  it("that take off more than is left to invoice are refused until a credit note makes room", async () => {
    // 1,273.81 now; 708.00 is invoiced and a draft holds the other 565.81. Taking 1,180.00 off leaves 93.81.
    const less = await call("post", `/contracts/${contractId}/change-orders`, MANAGER)
      .send({ title: "No wardrobe", lines: [{ description: "Wardrobe", amount: "1000", effect: "remove" }] })
      .expect(201);
    expect(less.body).toMatchObject({ number: "CO-2", totalMinor: -118000, valueAfterMinor: 9381 });
    const sign = () =>
      call("post", `/change-orders/${less.body.id as string}/sign`, MANAGER).send({
        signedByName: "Sangeetha R",
      });
    expect((await sign().expect(409)).body.error.code).toBe("over_invoiced");
    // Without the draft it is still less than the advance that was issued.
    const all = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body.items as {
      id: string;
      status: string;
    }[];
    const draft = all.find((i) => i.status === "draft")?.id ?? "";
    const advance = all.find((i) => i.status === "issued")?.id ?? "";
    await call("delete", `/invoices/${draft}`, ACCOUNTS).expect(200);
    expect((await sign().expect(409)).body.error.code).toBe("over_invoiced");
    expect((await call("get", `/contracts/${contractId}`, MANAGER).expect(200)).body.totalMinor).toBe(127381);
    // 650.00 of the advance is taken back: it is still for 58.00, which the smaller contract covers.
    await call("post", `/invoices/${advance}/credit-notes`, ACCOUNTS)
      .send({ amount: "650", reason: "The wardrobe was cancelled" })
      .expect(201);
    expect((await sign().expect(200)).body).toMatchObject({
      status: "signed",
      valueBeforeMinor: 127381,
      valueAfterMinor: 9381,
    });
    expect(await lines()).toEqual([
      { index: 0, label: "Advance", percent: "60", amountMinor: 5800, open: false },
      { index: 1, label: "On handover", percent: "40", amountMinor: 3581, open: true },
    ]);
  });

  it("signed after everything is invoiced leave a line of their own to invoice", async () => {
    await issue(1);
    expect((await lines()).map((l) => l.open)).toEqual([false, false]);
    expect((await raise(2).expect(400)).body.error.code).toBe("no_such_milestone");
    const more = await call("post", `/contracts/${contractId}/change-orders`, MANAGER)
      .send({ title: "A mirror", lines: [{ description: "Mirror", amount: "50", effect: "add" }] })
      .expect(201);
    await call("post", `/change-orders/${more.body.id as string}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R", signedOn: day(-2) })
      .expect(200);
    const label = "CO-1: A swing, no loft; CO-2: No wardrobe; CO-3: A mirror";
    expect((await lines())[2]).toEqual({ index: 2, label, percent: null, amountMinor: 5900, open: true });
    const extra = await raise(2).expect(201);
    expect(extra.body).toMatchObject({ label, milestone: 2, totalMinor: 5900 });
    expect(extra.body.amounts).toMatchObject({ taxableMinor: 5000, taxMinor: 900 });
    expect((await raise(2).expect(409)).body.error.code).toBe("invoice_exists");
    await call("post", `/invoices/${extra.body.id as string}/issue`, ACCOUNTS)
      .send({})
      .expect(200);
    expect((await lines())[2]).toMatchObject({ index: 2, amountMinor: 5900, open: false });
    // All of the contract's value is invoiced now, to the last paisa.
    expect((await call("get", `/contracts/${contractId}/money`, ACCOUNTS).expect(200)).body).toMatchObject({
      valueMinor: 15281,
      invoicedMinor: 15281,
      toInvoiceMinor: 0,
    });
    const list = await call("get", `/contracts/${contractId}/change-orders`, MANAGER).expect(200);
    expect(
      list.body.items.map((o: { number: string; status: string; totalMinor: number }) => [
        o.number,
        o.status,
        o.totalMinor,
      ]),
    ).toEqual([
      ["CO-1", "signed", 9381],
      ["CO-2", "signed", -118000],
      ["CO-3", "signed", 5900],
    ]);
  });

  it("are printed for the client to sign, and the contract is printed as it was signed with them listed", async () => {
    // A draft says "Draft" across it; an agreed one says who agreed.
    const draft = await call("post", `/contracts/${contractId}/change-orders`, MANAGER)
      .send({ title: "A shelf", lines: [{ description: "Shelf", amount: "10", effect: "add" }] })
      .expect(201);
    const draftId = draft.body.id as string;
    await call("post", `/change-orders/${draftId}/pdf`, OUTSIDER).send({}).expect(404);
    await call("post", `/change-orders/${draftId}/pdf`, UAE_ADMIN, "test-interiors").send({}).expect(404);
    await call("post", `/change-orders/${draftId}/pdf`, EXEC).send({ locale: "xx" }).expect(400);
    const before = queued.length;
    const asked = await call("post", `/change-orders/${draftId}/pdf`, EXEC).send({}).expect(202);
    expect(asked.body).toMatchObject({ status: "pending", locale: "en" });
    expect(asked.body.fileName).toMatch(/^C-\d{4}-\d{4}-CO-4-en\.pdf$/);
    expect(queued.slice(before)).toEqual([
      { name: "document-pdf", data: { tenantId: expect.any(String), documentId: asked.body.id } },
    ]);
    // The same again is the same document, and nothing more is queued.
    const again = await call("post", `/change-orders/${draftId}/pdf`, EXEC).send({}).expect(202);
    expect(again.body.id).toBe(asked.body.id);
    expect(queued).toHaveLength(before + 1);
    const kept = (await h.pool.query("SELECT kind, input FROM app.documents WHERE id=$1", [asked.body.id]))
      .rows[0] as { kind: string; input: { document: Record<string, unknown> } };
    expect(kept.kind).toBe("change_order");
    expect(kept.input.document).toMatchObject({
      number: "CO-4",
      title: "A shelf",
      final: false,
      currency: "INR",
      to: { name: "Change Sangeetha" },
      lines: [{ description: "Shelf", effect: "add", amountMinor: 1000 }],
      change: {
        taxableMinor: 1000,
        components: [
          { name: "CGST", rate: "9", amountMinor: 90 },
          { name: "SGST", rate: "9", amountMinor: 90 },
        ],
        totalMinor: 1180,
      },
      valueBeforeMinor: 15281,
      valueAfterMinor: 16461,
      afterInWords: "One hundred and sixty-four rupees and sixty-one paise only",
      signed: null,
    });
    expect(
      (await call("get", `/change-orders/${draftId}/pdf/${asked.body.id as string}`, EXEC).expect(200)).body,
    ).toMatchObject({ id: asked.body.id, status: "pending" });
    expect(
      (await call("get", `/change-orders/${draftId}/pdf/${asked.body.id as string}/file`, EXEC).expect(409))
        .body.error.code,
    ).toBe("not_ready");
    // Another change order's document is not this one's.
    await call("get", `/change-orders/${first}/pdf/${asked.body.id as string}`, EXEC).expect(404);
    const tamil = await call("post", `/change-orders/${first}/pdf`, EXEC).send({ locale: "ta" }).expect(202);
    expect(tamil.body.fileName).toMatch(/-CO-1-ta\.pdf$/);
    const agreed = (await h.pool.query("SELECT input FROM app.documents WHERE id=$1", [tamil.body.id]))
      .rows[0] as {
      input: { document: { final: boolean; signed: { byName: string } | null; valueAfterMinor: number } };
    };
    expect(agreed.input.document).toMatchObject({
      final: true,
      signed: { byName: "Sangeetha R" },
      valueBeforeMinor: 118000,
      valueAfterMinor: 127381,
    });
    await call("delete", `/change-orders/${draftId}`, MANAGER).expect(200);

    // The contract's own document is about what was signed: 1,180.00. What was agreed since is listed under it.
    const contract = await call("post", `/contracts/${contractId}/pdf`, MANAGER).send({}).expect(202);
    const printed = (await h.pool.query("SELECT input FROM app.documents WHERE id=$1", [contract.body.id]))
      .rows[0] as {
      input: {
        document: {
          value: { taxableMinor: number; totalMinor: number; components: { amountMinor: number }[] };
          amountInWords: string;
          changes: { orders: { number: string; totalMinor: number }[]; valueNowMinor: number };
        };
      };
    };
    expect(printed.input.document.value).toMatchObject({ taxableMinor: 100000, totalMinor: 118000 });
    expect(printed.input.document.value.components.map((c) => c.amountMinor)).toEqual([9000, 9000]);
    expect(printed.input.document.amountInWords).toMatch(/^One thousand one hundred and eighty rupees/);
    expect(printed.input.document.changes).toMatchObject({
      orders: [
        { number: "CO-1", totalMinor: 9381 },
        { number: "CO-2", totalMinor: -118000 },
        { number: "CO-3", totalMinor: 5900 },
      ],
      valueNowMinor: 15281,
    });
  });

  it("work the same in the UAE workspace, in dirhams with VAT", async () => {
    const uae = (method: "get" | "post" | "put", path: string) =>
      call(method, path, UAE_ADMIN, "test-interiors");
    const client = await uae("post", "/clients")
      .send({ kind: "individual", name: "Change Fatima" })
      .expect(201);
    const project = await uae("post", "/projects")
      .send({ name: "Change villa", clientId: client.body.id })
      .expect(201);
    const quote = await uae("post", `/projects/${project.body.id as string}/quotes`)
      .send({})
      .expect(201);
    const quoteId = quote.body.id as string;
    await uae("put", `/quotes/${quoteId}`)
      .send({
        title: "Villa works",
        issueDate: day(0),
        validUntil: day(15),
        rounding: "none",
        schedule: [
          { label: "On signing", percent: "50" },
          { label: "On handover", percent: "50" },
        ],
        sections: [
          { title: "Majlis", lines: [{ description: "Joinery", kind: "lump_sum", amount: "1000" }] },
        ],
      })
      .expect(200);
    await uae("post", `/quotes/${quoteId}/issue`).send({ version: 1 }).expect(200);
    await uae("post", `/quotes/${quoteId}/accept`).send({ version: 1 }).expect(200);
    const made = await uae("post", `/quotes/${quoteId}/contract`).send({}).expect(201);
    const id = made.body.id as string;
    await uae("post", `/contracts/${id}/sign`).send({ signedByName: "Fatima A" }).expect(200);
    expect(made.body.totalMinor).toBe(105000);
    const order = await uae("post", `/contracts/${id}/change-orders`)
      .send({ title: "Pergola", lines: [{ description: "Pergola", amount: "200", effect: "add" }] })
      .expect(201);
    expect(order.body).toMatchObject({
      number: "CO-1",
      currency: "AED",
      totalMinor: 21000,
      amounts: {
        groups: [
          {
            rate: "5",
            taxableMinor: 20000,
            components: [{ name: "VAT", rate: "5", amountMinor: 1000 }],
          },
        ],
      },
    });
    await uae("post", `/change-orders/${order.body.id as string}/sign`)
      .send({ signedByName: "Fatima A" })
      .expect(200);
    const after = (await uae("get", `/contracts/${id}/invoices`).expect(200)).body.milestones as Line[];
    // Nothing was invoiced yet: the new value is shared as the schedule shares it.
    expect(after.map((l) => l.amountMinor)).toEqual([63000, 63000]);
    // The other workspace's change order is not there for this one.
    await call("get", `/change-orders/${order.body.id as string}`, MANAGER).expect(404);
  });
});
