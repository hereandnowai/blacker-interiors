import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const SITE = "hand-supervisor@blacker.example";
const PM = "hand-pm@blacker.example";
const MANAGER = "hand-manager@blacker.example";
const OUTSIDER = "hand-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const CLIENT = `Handover client ${RUN}`;
const store = createMemoryStore();
const queued: { name: string; data: Record<string, unknown> }[] = [];
const queue: JobQueue = {
  enqueue: (name, data) => {
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
let projectId = "";
let contractNumber = "";
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(RUN)]);
const pdf = Buffer.from(`%PDF-1.7 signed ${RUN}`);

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
/** The names in an archive, read from its own directory. */
function names(archive: Buffer): string[] {
  const end = archive.length - 22;
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const length = archive.readUInt16LE(at + 28);
    out.push(archive.subarray(at + 46, at + 46 + length).toString("utf8"));
    at += 46 + length;
  }
  return out;
}

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: CLIENT })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `Handover 216/4 ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER)
    .send({ userId: h.userId(SITE) })
    .expect(200);
  // A signed contract of 1,18,000 with one change order of +5,900 that the client agreed to.
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: today(),
      validUntil: "2027-03-31",
      rounding: "none",
      sections: [
        {
          title: "Bedroom 1",
          lines: [
            { description: "Wardrobe, 3 doors", kind: "lump_sum", amount: "80000" },
            { description: "Loft", kind: "lump_sum", amount: "20000" },
          ],
        },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const contract = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
  const contractId = contract.body.id as string;
  contractNumber = contract.body.number as string;
  await call("post", `/contracts/${contractId}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R" })
    .expect(200);
  const change = await call("post", `/contracts/${contractId}/change-orders`, MANAGER)
    .send({
      title: "A swing in the balcony",
      lines: [{ description: "Swing", amount: "5000", effect: "add" }],
    })
    .expect(201);
  await call("post", `/change-orders/${change.body.id as string}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R", signedOn: today() })
    .expect(200);
  await call("post", `/contracts/${contractId}/signed-copies`, MANAGER)
    .set("Content-Type", "application/pdf")
    .set("X-File-Name", encodeURIComponent("Signed contract.pdf"))
    .send(pdf)
    .expect(201);
  // On site: a day with a photo, two snags (one closed) with a photo, and an inspection that is done.
  await call("put", `/projects/${projectId}/site-days/${today()}/log`, SITE)
    .send({ workDone: "Wardrobe fixed" })
    .expect(200);
  await call(
    "post",
    `/projects/${projectId}/site-days/${today()}/photos/0b1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`,
    SITE,
  )
    .set("Content-Type", "image/png")
    .set("X-File-Name", encodeURIComponent("Wardrobe.png"))
    .send(png)
    .expect(200);
  const snag = async (title: string): Promise<string> =>
    (await call("post", `/projects/${projectId}/site-items`, SITE).send({ kind: "snag", title }).expect(200))
      .body.id as string;
  const first = await snag("Door scratched");
  await snag("Skirting gap");
  await call("post", `/site-items/${first}/photos/1b1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`, SITE)
    .set("Content-Type", "image/png")
    .set("X-File-Name", encodeURIComponent("Scratch.png"))
    .send(png)
    .expect(200);
  await call("post", `/site-items/${first}/fix`, SITE).send({}).expect(200);
  await call("post", `/site-items/${first}/close`, PM).send({}).expect(200);
  const inspection = await call("post", `/projects/${projectId}/inspections`, SITE)
    .send({ templateId: "starter", locale: "en" })
    .expect(200);
  await call("put", `/inspections/${inspection.body.id as string}/answers`, SITE)
    .send({ points: (inspection.body.points as { id: string }[]).map((p) => ({ id: p.id, result: "pass" })) })
    .expect(200);
  await call("post", `/inspections/${inspection.body.id as string}/done`, PM).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("the handover pack", () => {
  it("says how things stand before the handover, to everyone on the project", async () => {
    const seen = await call("get", `/handovers/${projectId}`, SITE).expect(200);
    expect(seen.body).toMatchObject({
      project: { id: projectId },
      client: CLIENT,
      handedOverOn: null,
      warrantyNotes: null,
      contract: { number: contractNumber, currency: "INR", valueMinor: 12390000, changeOrders: 1 },
      snags: { raised: 2, closed: 1, open: 1 },
      inspections: { done: 1, open: 0 },
      files: { documents: 0, signed: 1, photos: 2 },
      warnings: ["snags_open", "no_date"],
      actions: [],
    });
    await call("get", `/handovers/${projectId}`, OUTSIDER).expect(404);
    await call("get", `/handovers/${projectId}`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("takes the day and the warranty from whoever inspects", async () => {
    const body = {
      handedOverOn: "2026-11-20",
      warrantyNotes: "Hardware: 5 years.\nWoodwork: 1 year.",
      notes: " ",
    };
    await call("put", `/handovers/${projectId}`, SITE).send(body).expect(403);
    await call("put", `/handovers/${projectId}`, PM).send({ handedOverOn: "soon" }).expect(400);
    const saved = await call("put", `/handovers/${projectId}`, PM).send(body).expect(200);
    expect(saved.body).toMatchObject({
      handedOverOn: "2026-11-20",
      warrantyNotes: "Hardware: 5 years.\nWoodwork: 1 year.",
      notes: null,
      warnings: ["snags_open"],
      actions: ["edit"],
    });
  });

  it("is printed with what was built, the contract as signed and as it stands, and what is left to close", async () => {
    const asked = await call("post", `/handovers/${projectId}/pdf`, SITE).send({ locale: "en" }).expect(202);
    expect(asked.body).toMatchObject({ status: "pending", fileName: "handover-en.pdf" });
    expect(queued.at(-1)).toMatchObject({ name: "document-pdf", data: { documentId: asked.body.id } });
    const kept = await h.pool.query("SELECT kind, entity_id, input FROM app.documents WHERE id = $1", [
      asked.body.id,
    ]);
    expect(kept.rows[0]).toMatchObject({ kind: "handover_pack", entity_id: projectId });
    expect(kept.rows[0].input.document).toMatchObject({
      locale: "en",
      project: `Handover 216/4 ${RUN}`,
      client: CLIENT,
      handedOverOn: "2026-11-20",
      work: [{ title: "Bedroom 1", lines: ["Wardrobe, 3 doors", "Loft"] }],
      contract: {
        number: contractNumber,
        currency: "INR",
        // 1,00,000 and 18% as it was signed; 5,000 and its tax more since.
        signedMinor: 11800000,
        changes: [{ number: "CO-1", title: "A swing in the balcony", totalMinor: 590000 }],
        valueMinor: 12390000,
      },
      snags: { raised: 2, closed: 1, open: [{ number: 2, title: "Skirting gap", fixed: false }] },
      inspections: [{ title: "Before handover", pass: 10, fail: 0, na: 0, done: true }],
      warrantyNotes: "Hardware: 5 years.\nWoodwork: 1 year.",
      notes: null,
    });
    // Asked for again with nothing changed, it is the same document.
    const again = await call("post", `/handovers/${projectId}/pdf`, PM).send({ locale: "en" }).expect(202);
    expect(again.body.id).toBe(asked.body.id);
    const state = await call("get", `/handovers/${projectId}/pdf/${asked.body.id as string}`, SITE).expect(
      200,
    );
    expect(state.body.status).toBe("pending");
    await call("post", `/handovers/${projectId}/pdf`, OUTSIDER).send({ locale: "en" }).expect(404);
  });

  it("gives the project's documents and photos as one zip", async () => {
    const res = await call("get", `/handovers/${projectId}/documents.zip`, SITE)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (c: Buffer) => chunks.push(c));
        response.on("end", () => {
          done(null, Buffer.concat(chunks));
        });
      })
      .expect(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="handover-documents.zip"');
    expect(names(res.body as Buffer)).toEqual([
      `photos/${today()}-Wardrobe.png`,
      "photos/snag-1-Scratch.png",
      `signed/${contractNumber}-Signed contract.pdf`,
    ]);
    // A file that is no longer what was stored is left out rather than handed over.
    const key = store.keys().find((k) => k.includes("site_item_photo")) ?? "";
    await store.put(key, Buffer.from("tampered"), "image/png");
    const second = await call("get", `/handovers/${projectId}/documents.zip`, PM)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (c: Buffer) => chunks.push(c));
        response.on("end", () => {
          done(null, Buffer.concat(chunks));
        });
      })
      .expect(200);
    expect(names(second.body as Buffer)).toEqual([
      `photos/${today()}-Wardrobe.png`,
      `signed/${contractNumber}-Signed contract.pdf`,
    ]);
    await call("get", `/handovers/${projectId}/documents.zip`, OUTSIDER).expect(404);
  });
});
