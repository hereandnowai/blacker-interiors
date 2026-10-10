import { createHash } from "node:crypto";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "cpdf-manager@blacker.example";
const EXEC = "cpdf-exec@blacker.example";
const OUTSIDER = "cpdf-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";
let contractId = "";
let number = "";

/** Stands in for the worker's queue: remembers the jobs, and can refuse them like a queue that is down. */
const queued: { name: string; data: Record<string, unknown> }[] = [];
let queueDown = false;
const queue: JobQueue = {
  enqueue: (name, data) => {
    if (queueDown) return Promise.reject(new Error("ECONNREFUSED"));
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const store = createMemoryStore();

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const ask = (email: string, body: Record<string, unknown> = {}, id = contractId) =>
  call("post", `/contracts/${id}/pdf`, email).send(body);
/** What was kept to be printed for a document. */
const kept = async (documentId: string) =>
  (await h.pool.query("SELECT input, kind, entity_id FROM app.documents WHERE id=$1", [documentId]))
    .rows[0] as {
    input: { document: Record<string, unknown>; logo: unknown };
    kind: string;
    entity_id: string;
  };

/** What the worker does when it has printed a document: store the file, and say so. */
async function print(documentId: string, bytes: Uint8Array): Promise<string> {
  const row = (await h.pool.query("SELECT tenant_id, entity_id FROM app.documents WHERE id=$1", [documentId]))
    .rows[0] as { tenant_id: string; entity_id: string };
  const key = `tenants/${row.tenant_id}/contracts/${row.entity_id}/${documentId}.pdf`;
  await store.put(key, bytes, "application/pdf");
  await h.pool.query(
    "UPDATE app.documents SET status='ready', object_key=$2, sha256=$3, bytes=$4, pages=2 WHERE id=$1",
    [documentId, key, sha(bytes), bytes.length],
  );
  return key;
}

/** A contract in draft from an accepted quote of 1,180.00 with a schedule. */
async function contract(): Promise<{ id: string; number: string }> {
  const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
  const id = made.body.id as string;
  await call("put", `/quotes/${id}`, EXEC)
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
  await call("post", `/quotes/${id}/issue`, EXEC).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${id}/accept`, EXEC).send({ version: 1 }).expect(200);
  const c = await call("post", `/quotes/${id}/contract`, EXEC).send({}).expect(201);
  return { id: c.body.id as string, number: c.body.number as string };
}

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue).overrideProvider(STORAGE).useValue(store),
  });
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Cpdf Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Cpdf 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
  ({ id: contractId, number } = await contract());
});

afterAll(async () => {
  await h.close();
});

describe("a contract's PDF", () => {
  let first = "";

  it("is asked for by anyone who reads the contract, handed to the worker once, and holds what will be printed", async () => {
    await ask(OUTSIDER).expect(404);
    await call("post", `/contracts/${contractId}/pdf`, UAE_ADMIN, "test-interiors").send({}).expect(404);
    await ask(EXEC, { locale: "fr" }).expect(400);
    const asked = await ask(EXEC).expect(202);
    first = asked.body.id as string;
    expect(asked.body).toEqual({
      id: first,
      status: "pending",
      locale: "en",
      fileName: `${number}-en.pdf`,
      bytes: null,
      pages: null,
      sha256: null,
    });
    expect(queued).toEqual([
      { name: "document-pdf", data: { tenantId: expect.any(String), documentId: first } },
    ]);
    // Asked again, by someone else too: the same document, and no second job.
    expect((await ask(MANAGER).expect(202)).body.id).toBe(first);
    expect(queued).toHaveLength(1);

    const { input, kind, entity_id: entity } = await kept(first);
    expect(kind).toBe("contract");
    expect(entity).toBe(contractId);
    expect(input.logo).toBeNull();
    expect(input.document).toMatchObject({
      locale: "en",
      to: { name: "Cpdf Sangeetha", lines: [] },
      number,
      title: "Bedroom works",
      date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
      final: false,
      currency: "INR",
      value: {
        taxableMinor: 100000,
        components: [
          { name: "CGST", rate: "9", amountMinor: 9000 },
          { name: "SGST", rate: "9", amountMinor: 9000 },
        ],
        roundingMinor: 0,
        totalMinor: 118000,
      },
      amountInWords: "One thousand one hundred and eighty rupees only",
      schedule: [
        { label: "Advance", percent: "60", amountMinor: 70800 },
        { label: "On handover", percent: "40", amountMinor: 47200 },
      ],
      retentionPercent: null,
      signed: null,
    });
    // The letterhead is the workspace's, and the wording has its merge fields filled in.
    expect((input.document.letterhead as { name: string }).name).toBe("Blacker Interiors");
    const wording = JSON.stringify(input.document.sections);
    expect(wording).toContain("Cpdf Sangeetha");
    expect(wording).not.toContain("{{");
    expect((await call("get", `/contracts/${contractId}/pdf/${first}`, EXEC).expect(200)).body.status).toBe(
      "pending",
    );
    const early = await call("get", `/contracts/${contractId}/pdf/${first}/file`, EXEC).expect(409);
    expect(early.body.error.code).toBe("not_ready");

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='contract_document' AND entity_id=$1",
      [first],
    );
    expect(audit.rows).toHaveLength(2);
  });

  it("is another document in another language, or once the contract has changed", async () => {
    const arabic = await ask(EXEC, { locale: "ar" }).expect(202);
    expect(arabic.body).toMatchObject({ locale: "ar", fileName: `${number}-ar.pdf` });
    expect(arabic.body.id).not.toBe(first);
    expect((await kept(arabic.body.id as string)).input.document.amountInWords).not.toBe(
      "One thousand one hundred and eighty rupees only",
    );
    await call("patch", `/contracts/${contractId}`, EXEC).send({ retentionPercent: "2.5" }).expect(200);
    const changed = await ask(EXEC).expect(202);
    expect(changed.body.id).not.toBe(first);
    expect((await kept(changed.body.id as string)).input.document.retentionPercent).toBe("2.5");
    expect(queued).toHaveLength(3);

    // Gone out and signed: no longer a draft, and it says who signed.
    await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R", signedOn: day(-1) })
      .expect(200);
    const signed = await ask(EXEC).expect(202);
    expect((await kept(signed.body.id as string)).input.document).toMatchObject({
      final: true,
      signed: { byName: "Sangeetha R", on: day(-1) },
    });
  });

  it("is downloaded once it is printed, checked against its checksum, and made again when the file is not right", async () => {
    const asked = await ask(EXEC).expect(202);
    const id = asked.body.id as string;
    const bytes = Buffer.from("%PDF-1.7 a contract");
    const key = await print(id, bytes);
    const ready = await call("get", `/contracts/${contractId}/pdf/${id}`, EXEC).expect(200);
    expect(ready.body).toMatchObject({ status: "ready", bytes: bytes.length, pages: 2, sha256: sha(bytes) });
    const file = await call("get", `/contracts/${contractId}/pdf/${id}/file`, EXEC).buffer(true).expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-disposition"]).toBe(`attachment; filename="${number}-en.pdf"`);
    expect(file.headers["cache-control"]).toBe("private, no-store");
    expect(Buffer.compare(file.body as Buffer, bytes)).toBe(0);
    // Not through another contract, and not by someone who cannot see this one.
    const other = await contract();
    await call("get", `/contracts/${other.id}/pdf/${id}`, EXEC).expect(404);
    await call("get", `/contracts/${other.id}/pdf/${id}/file`, EXEC).expect(404);
    await call("get", `/contracts/${contractId}/pdf/${id}/file`, OUTSIDER).expect(404);
    await call("get", `/contracts/${contractId}/pdf/${id}/file`, UAE_ADMIN, "test-interiors").expect(404);

    // The stored file is not what was recorded: the document is forgotten, and asking again starts afresh.
    await store.put(key, Buffer.from("%PDF-1.7 something else"), "application/pdf");
    const damaged = await call("get", `/contracts/${contractId}/pdf/${id}/file`, EXEC).expect(404);
    expect(damaged.body.error.code).toBe("file_missing");
    expect(await store.get(key)).toBeNull();
    const before = queued.length;
    const again = await ask(EXEC).expect(202);
    expect(again.body).toMatchObject({ status: "pending" });
    expect(again.body.id).not.toBe(id);
    expect(queued).toHaveLength(before + 1);
  });

  it("is not started while the queue is down, not made for a cancelled contract, and goes with a removed draft", async () => {
    const draft = await contract();
    queueDown = true;
    const down = await ask(EXEC, {}, draft.id).expect(503);
    expect(down.body.error.code).toBe("queue_unavailable");
    queueDown = false;
    // Nothing was kept, so asking again starts it.
    const asked = await ask(EXEC, {}, draft.id).expect(202);
    const key = await print(asked.body.id as string, Buffer.from("%PDF-1.7 a draft"));
    expect(await store.get(key)).not.toBeNull();
    await call("delete", `/contracts/${draft.id}`, EXEC).expect(200);
    expect(await store.get(key)).toBeNull();
    const left = await h.pool.query("SELECT count(*)::int AS n FROM app.documents WHERE entity_id=$1", [
      draft.id,
    ]);
    expect(left.rows).toEqual([{ n: 0 }]);

    const gone = await contract();
    await call("post", `/contracts/${gone.id}/cancel`, MANAGER)
      .send({ reason: "Changed their mind" })
      .expect(200);
    const refused = await ask(EXEC, {}, gone.id).expect(409);
    expect(refused.body.error.code).toBe("contract_cancelled");
  });
});
