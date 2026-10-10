import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "con-manager@blacker.example";
const EXEC = "con-exec@blacker.example";
const DESIGNER = "con-designer@blacker.example";
const OUTSIDER = "con-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";
let quoteId = "";
let contractId = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** One room of 100,000.00; GST of 18% comes on top: 118,000.00, of which 60% and 40%. */
const content = () => ({
  title: "Bedroom works",
  issueDate: day(0),
  validUntil: day(15),
  rounding: "none",
  schedule: [
    { label: "Advance", percent: "60" },
    { label: "On handover", percent: "40" },
  ],
  sections: [
    {
      title: "Bedroom",
      serial: 1,
      lines: [
        { description: "Wardrobe", kind: "measured", width: "10", height: "8", unit: "sqft", rate: "1000" },
        { description: "Transport", kind: "lump_sum", amount: "20000" },
      ],
    },
  ],
});

/** A quote on the project, written and issued by the sales executive; accepted unless told otherwise. */
async function quote(accepted = true): Promise<string> {
  const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
  const id = made.body.id as string;
  await call("put", `/quotes/${id}`, EXEC).send(content()).expect(200);
  await call("post", `/quotes/${id}/issue`, EXEC).send({ version: 1 }).expect(200);
  if (accepted) await call("post", `/quotes/${id}/accept`, EXEC).send({ version: 1 }).expect(200);
  return id;
}

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Contract Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Contract 216/4 interiors", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  for (const userId of [exec, designer])
    await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId }).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("a contract", () => {
  it("is made from a quote only once the client has accepted it", async () => {
    quoteId = await quote(false);
    const early = await call("post", `/quotes/${quoteId}/contract`, EXEC).send({}).expect(409);
    expect(early.body.error.code).toBe("quote_not_accepted");
    await call("post", `/quotes/${quoteId}/accept`, EXEC).send({ version: 1 }).expect(200);
    // Someone who only reads, and someone who is not on the project.
    await call("post", `/quotes/${quoteId}/contract`, DESIGNER).send({}).expect(403);
    await call("post", `/quotes/${quoteId}/contract`, OUTSIDER).send({}).expect(404);

    const made = await call("post", `/quotes/${quoteId}/contract`, EXEC).send({}).expect(201);
    contractId = made.body.id as string;
    expect(made.body.number).toMatch(/^C-\d{4}-\d{4}$/);
    expect(made.body).toMatchObject({
      title: "Bedroom works",
      status: "draft",
      projectId,
      quoteId,
      quoteVersionNo: 1,
      currency: "INR",
      totalMinor: 11800000,
      retentionPercent: "0.00",
      timezone: "Asia/Kolkata",
      // The quote's own figures, taken apart: nothing is worked out again.
      value: {
        groups: [
          {
            rate: "18",
            taxableMinor: 10000000,
            components: [
              { name: "CGST", rate: "9", amountMinor: 900000 },
              { name: "SGST", rate: "9", amountMinor: 900000 },
            ],
          },
        ],
        taxableMinor: 10000000,
        taxMinor: 1800000,
        roundingMinor: 0,
        totalMinor: 11800000,
      },
      schedule: [
        { label: "Advance", percent: "60", amountMinor: 7080000 },
        { label: "On handover", percent: "40", amountMinor: 4720000 },
      ],
      // The writer changes or removes a draft; sending it out is for those who approve.
      actions: ["edit", "delete"],
      history: { createdBy: "Asha Exec", sentAt: null, signedByName: null, cancelledAt: null },
    });
    expect(made.body.amountInWords).toMatch(/lakh/i);
    const quoted = await call("get", `/quotes/${quoteId}`, EXEC).expect(200);
    expect(quoted.body.version.totals.payableRoundedMinor).toBe(made.body.totalMinor);

    const again = await call("post", `/quotes/${quoteId}/contract`, EXEC).send({}).expect(409);
    expect(again.body.error.code).toBe("contract_exists");
  });

  it("is seen by those who see its project, and by nobody else", async () => {
    const list = await call("get", `/projects/${projectId}/contracts`, DESIGNER).expect(200);
    expect(list.body.items).toMatchObject([{ id: contractId, status: "draft", totalMinor: 11800000 }]);
    const read = await call("get", `/contracts/${contractId}`, DESIGNER).expect(200);
    expect(read.body.actions).toEqual([]);
    expect((await call("get", `/contracts/${contractId}`, MANAGER).expect(200)).body.actions).toEqual([
      "edit",
      "send",
      "sign",
      "cancel",
      "delete",
    ]);
    await call("get", `/projects/${projectId}/contracts`, OUTSIDER).expect(404);
    await call("get", `/contracts/${contractId}`, OUTSIDER).expect(404);
    await call("get", `/contracts/${contractId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("post", `/contracts/${contractId}/send`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("can be changed while it has not gone out", async () => {
    await call("patch", `/contracts/${contractId}`, DESIGNER).send({ title: "Mine" }).expect(403);
    await call("patch", `/contracts/${contractId}`, EXEC).send({ retentionPercent: "101" }).expect(400);
    await call("patch", `/contracts/${contractId}`, EXEC).send({ totalMinor: 1 }).expect(400);
    const changed = await call("patch", `/contracts/${contractId}`, EXEC)
      .send({ title: "Interiors for 216/4", retentionPercent: "5" })
      .expect(200);
    expect(changed.body).toMatchObject({ title: "Interiors for 216/4", retentionPercent: "5.00" });
    // What was agreed is not touched by this.
    expect(changed.body.totalMinor).toBe(11800000);
  });

  it("is sent for signature by someone who may approve, and then stays as it is", async () => {
    await call("post", `/contracts/${contractId}/send`, EXEC).expect(403);
    const sent = await call("post", `/contracts/${contractId}/send`, MANAGER).expect(200);
    expect(sent.body).toMatchObject({ status: "sent", actions: ["sign", "cancel"] });
    expect(sent.body.history).toMatchObject({ sentBy: "Mani Manager" });
    expect(sent.body.history.sentAt).not.toBeNull();
    expect((await call("get", `/contracts/${contractId}`, EXEC).expect(200)).body.actions).toEqual([]);

    const twice = await call("post", `/contracts/${contractId}/send`, MANAGER).expect(409);
    expect(twice.body.error.code).toBe("contract_wrong_state");
    const late = await call("patch", `/contracts/${contractId}`, EXEC).send({ title: "Late" }).expect(409);
    expect(late.body.error.code).toBe("contract_wrong_state");
    expect((await call("delete", `/contracts/${contractId}`, EXEC).expect(409)).body.error.code).toBe(
      "contract_wrong_state",
    );
  });

  it("is signed: who signed is recorded, and a signed contract is not cancelled", async () => {
    await call("post", `/contracts/${contractId}/sign`, MANAGER).send({}).expect(400);
    await call("post", `/contracts/${contractId}/sign`, EXEC)
      .send({ signedByName: "Sangeetha R" })
      .expect(403);
    const future = await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R", signedOn: day(2) })
      .expect(409);
    expect(future.body.error.code).toBe("signed_in_future");

    const signed = await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
    expect(signed.body).toMatchObject({
      status: "signed",
      // What is left: to attach the signed copy and, at handover, to release the 5% that is held back.
      actions: ["attach", "release"],
      signedCopies: [],
      history: { signedByName: "Sangeetha R", signedRecordedBy: "Mani Manager" },
    });
    expect(Date.now() - new Date(signed.body.signedAt as string).getTime()).toBeLessThan(60_000);

    const cancel = await call("post", `/contracts/${contractId}/cancel`, MANAGER)
      .send({ reason: "Changed their mind" })
      .expect(409);
    expect(cancel.body.error.code).toBe("contract_wrong_state");
    // The quote it was made from stays too.
    const kept = await call("delete", `/quotes/${quoteId}`, MANAGER).expect(409);
    expect(kept.body.error.code).toBe("quote_has_contract");

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='contract' AND entity_id=$1 ORDER BY created_at",
      [contractId],
    );
    // Each as the method and the last part of its address.
    const steps = audit.rows.map((r) => {
      const [method = "", path = ""] = (r.action as string).split(" ");
      return `${method} ${path.split("/").pop() ?? ""}`;
    });
    expect(steps).toEqual(["POST contract", "PATCH :id", "POST send", "POST sign"]);
  });

  it("makes room for another when it is cancelled, and a draft can be removed", async () => {
    const other = await quote();
    const first = await call("post", `/quotes/${other}/contract`, EXEC).send({}).expect(201);
    const firstId = first.body.id as string;
    await call("post", `/contracts/${firstId}/cancel`, MANAGER).send({}).expect(400);
    await call("post", `/contracts/${firstId}/cancel`, EXEC).send({ reason: "Mine" }).expect(403);
    const cancelled = await call("post", `/contracts/${firstId}/cancel`, MANAGER)
      .send({ reason: "The client changed the scope" })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: "cancelled",
      actions: [],
      history: { cancelledBy: "Mani Manager", cancelReason: "The client changed the scope" },
    });

    const second = await call("post", `/quotes/${other}/contract`, EXEC).send({}).expect(201);
    const secondId = second.body.id as string;
    expect(second.body.number).not.toBe(first.body.number);
    // Signed on paper the day before, without having been sent from here.
    const signed = await call("post", `/contracts/${secondId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R", signedOn: day(-1) })
      .expect(200);
    expect(signed.body).toMatchObject({ status: "signed", signedAt: `${day(-1)}T12:00:00.000Z` });
    const list = await call("get", `/projects/${projectId}/contracts`, MANAGER).expect(200);
    expect(
      (list.body.items as { quoteId: string; status: string }[])
        .filter((c) => c.quoteId === other)
        .map((c) => c.status)
        .sort(),
    ).toEqual(["cancelled", "signed"]);

    const third = await quote();
    const draftId = (await call("post", `/quotes/${third}/contract`, EXEC).send({}).expect(201)).body
      .id as string;
    await call("delete", `/contracts/${draftId}`, DESIGNER).expect(403);
    await call("delete", `/contracts/${draftId}`, EXEC).expect(200);
    await call("get", `/contracts/${draftId}`, EXEC).expect(404);
    // With its contract gone the quote can be removed again.
    await call("delete", `/quotes/${third}`, MANAGER).expect(200);
  });

  it("is in dirhams with VAT in the UAE workspace", async () => {
    const uae = (method: "get" | "post" | "put", path: string) =>
      call(method, path, UAE_ADMIN, "test-interiors");
    const client = await uae("post", "/clients")
      .send({ kind: "individual", name: "Contract Fatima" })
      .expect(201);
    const project = await uae("post", "/projects")
      .send({ name: "Contract villa", clientId: client.body.id })
      .expect(201);
    const made = await uae("post", `/projects/${project.body.id as string}/quotes`)
      .send({})
      .expect(201);
    const id = made.body.id as string;
    await uae("put", `/quotes/${id}`)
      .send({
        title: "Villa works",
        issueDate: day(0),
        validUntil: day(15),
        rounding: "none",
        schedule: [{ label: "On signing", percent: "100" }],
        sections: [
          { title: "Majlis", lines: [{ description: "Joinery", kind: "lump_sum", amount: "1000" }] },
        ],
      })
      .expect(200);
    await uae("post", `/quotes/${id}/issue`).send({ version: 1 }).expect(200);
    await uae("post", `/quotes/${id}/accept`).send({ version: 1 }).expect(200);
    const contract = await uae("post", `/quotes/${id}/contract`).send({}).expect(201);
    expect(contract.body).toMatchObject({
      currency: "AED",
      totalMinor: 105000,
      value: {
        groups: [
          { rate: "5", taxableMinor: 100000, components: [{ name: "VAT", rate: "5", amountMinor: 5000 }] },
        ],
        taxMinor: 5000,
        roundingMinor: 0,
      },
      schedule: [{ label: "On signing", percent: "100", amountMinor: 105000 }],
    });
    await call("get", `/contracts/${contract.body.id as string}`, MANAGER).expect(404);
  });
});
