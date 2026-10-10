import { createHash } from "node:crypto";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const OWNER = "pdf-owner@blacker.example";
const EXEC = "pdf-exec@blacker.example";
const DESIGNER = "pdf-designer@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let quoteId = "";
let quoteNumber = "";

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

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
// The smallest pictures there are: a 1x1 PNG, and the first bytes of a JPEG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const logo = (bytes: Buffer, contentType: string) => ({ contentType, data: bytes.toString("base64") });

/** What the worker does when it has printed a document: store the file, and say so. */
async function print(documentId: string, bytes: Uint8Array): Promise<string> {
  const row = (
    await h.pool.query("SELECT tenant_id, quote_id FROM app.quote_documents WHERE id=$1", [documentId])
  ).rows[0] as { tenant_id: string; quote_id: string };
  const key = `tenants/${row.tenant_id}/quotes/${row.quote_id}/${documentId}.pdf`;
  await store.put(key, bytes, "application/pdf");
  await h.pool.query(
    "UPDATE app.quote_documents SET status='ready', object_key=$2, sha256=$3, bytes=$4, pages=2 WHERE id=$1",
    [documentId, key, sha(bytes), bytes.length],
  );
  return key;
}

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue).overrideProvider(STORAGE).useValue(store),
  });
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  const client = await call("post", "/clients", OWNER)
    .send({ kind: "individual", name: "Pdf Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", OWNER)
    .send({ name: "Pdf 216/4 interiors", clientId: client.body.id })
    .expect(201);
  for (const userId of [exec, designer])
    await call("post", `/projects/${project.body.id as string}/members`, OWNER)
      .send({ userId })
      .expect(200);
  const quote = await call("post", `/projects/${project.body.id as string}/quotes`, EXEC)
    .send({})
    .expect(201);
  quoteId = quote.body.id as string;
  quoteNumber = quote.body.number as string;
  await call("put", `/quotes/${quoteId}`, EXEC)
    .send({
      title: "Bedroom works",
      sections: [
        {
          title: "Bedroom",
          serial: 1,
          lines: [
            {
              description: "Wardrobe",
              kind: "measured",
              width: "10",
              height: "8",
              unit: "sqft",
              rate: "1000",
            },
          ],
        },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  // Leave the workspace's letterhead as other suites expect it: not set.
  await h.pool.query(
    "DELETE FROM app.tenant_settings WHERE key IN ('letterhead','letterhead.logo') AND tenant_id = (SELECT id FROM platform.tenants WHERE slug='blacker')",
  );
  await h.close();
});

describe("the letterhead", () => {
  const EMPTY = {
    bandColour: null,
    footerColour: null,
    address: null,
    phone: null,
    email: null,
    website: null,
    signatoryName: null,
    signatoryTitle: null,
  };
  const MINE = {
    ...EMPTY,
    bandColour: "#efe3d5",
    footerColour: "#7a4a2e",
    address: "#685, 2nd floor, P.H.Road, Chennai",
    phone: "98842 25678",
    signatoryName: "K. Kulasekaran",
    signatoryTitle: "Proprietor",
  };

  it("is read by everyone in the workspace and changed by whoever looks after its settings", async () => {
    await h.pool.query(
      "DELETE FROM app.tenant_settings WHERE key IN ('letterhead','letterhead.logo') AND tenant_id = (SELECT id FROM platform.tenants WHERE slug='blacker')",
    );
    expect((await call("get", "/letterhead", DESIGNER).expect(200)).body).toEqual({
      name: "Blacker Interiors",
      letterhead: EMPTY,
      logo: null,
    });
    await call("put", "/letterhead", EXEC).send(MINE).expect(403);
    await call("put", "/letterhead", OWNER)
      .send({ ...MINE, bandColour: "beige" })
      .expect(400);
    await call("put", "/letterhead", OWNER)
      .send({ ...MINE, logo: "x" })
      .expect(400);
    const saved = await call("put", "/letterhead", OWNER)
      .send({ ...MINE, bandColour: "#EFE3D5" })
      .expect(200);
    expect(saved.body).toEqual({ name: "Blacker Interiors", letterhead: MINE, logo: null });
    // Another workspace has its own.
    expect((await call("get", "/letterhead", UAE_ADMIN, "test-interiors").expect(200)).body).toMatchObject({
      name: "Test Interiors LLC",
      letterhead: EMPTY,
    });
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE entity_type='letterhead' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows[0].after.letterhead).toMatchObject({ signatoryName: "K. Kulasekaran" });
  });

  it("takes a logo that is a real picture of a known kind, keeps it in the store, and replaces or removes it", async () => {
    await call("put", "/letterhead/logo", EXEC).send(logo(PNG, "image/png")).expect(403);
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    for (const bad of [
      { contentType: "image/svg+xml", data: svg.toString("base64") }, // not a kind a logo may be
      logo(svg, "image/png"), // called a PNG, but is not one
      logo(PNG, "image/jpeg"), // a PNG called a JPEG
      logo(Buffer.concat([PNG, Buffer.alloc(500_001)]), "image/png"), // too large
      { contentType: "image/png", data: "not base64!" },
    ])
      await call("put", "/letterhead/logo", OWNER).send(bad).expect(400);
    expect(store.keys()).toEqual([]);

    const saved = await call("put", "/letterhead/logo", OWNER).send(logo(PNG, "image/png")).expect(200);
    expect(saved.body.logo).toEqual({ contentType: "image/png", bytes: PNG.length, sha256: sha(PNG) });
    const [key] = store.keys();
    expect(key).toMatch(/^tenants\/[0-9a-f-]{36}\/letterhead\/logo-[0-9a-f]{16}\.png$/);
    const shown = await call("get", "/letterhead/logo", DESIGNER).buffer(true).expect(200);
    expect(shown.headers["content-type"]).toBe("image/png");
    expect(Buffer.compare(shown.body as Buffer, PNG)).toBe(0);
    await call("get", "/letterhead/logo", UAE_ADMIN, "test-interiors").expect(404);

    // A new logo takes the old one's place in the store; removing it leaves nothing behind.
    await call("put", "/letterhead/logo", OWNER).send(logo(JPEG, "image/jpeg")).expect(200);
    expect(store.keys()).toHaveLength(1);
    expect(store.keys()[0]).toMatch(/\.jpg$/);
    await call("delete", "/letterhead/logo", EXEC).expect(403);
    expect((await call("delete", "/letterhead/logo", OWNER).expect(200)).body.logo).toBeNull();
    expect(store.keys()).toEqual([]);
    await call("get", "/letterhead/logo", OWNER).expect(404);
    await call("put", "/letterhead/logo", OWNER).send(logo(PNG, "image/png")).expect(200);
  });
});

describe("a quote's PDF", () => {
  const input = async (documentId: string) =>
    (await h.pool.query("SELECT input FROM app.quote_documents WHERE id=$1", [documentId])).rows[0].input as {
      logo: { key: string; sha256: string } | null;
      document: Record<string, unknown> & {
        letterhead: Record<string, unknown>;
        to: { name: string; lines: string[] };
        totals: Record<string, number>;
      };
    };
  let first = "";

  it("is asked for by anyone who reads the quote, handed to the worker once, and holds what will be printed", async () => {
    await call("post", `/quotes/${quoteId}/pdf`, UAE_ADMIN, "test-interiors")
      .send({ version: 1 })
      .expect(404);
    await call("post", `/quotes/${quoteId}/pdf`, DESIGNER).send({ version: 9 }).expect(404);
    await call("post", `/quotes/${quoteId}/pdf`, DESIGNER).send({ version: 1, locale: "fr" }).expect(400);
    queued.length = 0;
    const asked = await call("post", `/quotes/${quoteId}/pdf`, DESIGNER).send({ version: 1 }).expect(202);
    first = asked.body.id as string;
    expect(asked.body).toEqual({
      id: first,
      status: "pending",
      locale: "en",
      versionNo: 1,
      fileName: `${quoteNumber}-v1-en.pdf`,
      bytes: null,
      pages: null,
      sha256: null,
    });
    expect(queued).toEqual([
      { name: "quote-pdf", data: { tenantId: expect.any(String), documentId: first } },
    ]);
    // The same thing asked for again, by someone else: the same document, and no second job.
    expect(
      (await call("post", `/quotes/${quoteId}/pdf`, EXEC).send({ version: 1 }).expect(202)).body.id,
    ).toBe(first);
    expect(queued).toHaveLength(1);
    expect((await call("get", `/quotes/${quoteId}/pdf/${first}`, EXEC).expect(200)).body.status).toBe(
      "pending",
    );
    expect(
      (await call("get", `/quotes/${quoteId}/pdf/${first}/file`, EXEC).expect(409)).body.error.code,
    ).toBe("not_ready");

    const stored = await input(first);
    expect(stored.logo).toMatchObject({ sha256: sha(PNG), contentType: "image/png" });
    expect(stored.document).toMatchObject({
      locale: "en",
      number: quoteNumber,
      title: "Bedroom works",
      versionNo: 1,
      final: false, // a draft
      currency: "INR",
      to: { name: "Pdf Sangeetha", lines: [] },
      amountInWords: "Ninety-four thousand four hundred rupees only",
    });
    expect(stored.document.letterhead).toMatchObject({
      name: "Blacker Interiors",
      logo: null, // the worker puts the picture in
      bandColour: "#efe3d5",
      signatoryName: "K. Kulasekaran",
    });
    expect(stored.document.totals).toMatchObject({ totalMinor: 8000000, payableRoundedMinor: 9440000 });
  });

  it("is another document in another language, or once the quote or the letterhead has changed", async () => {
    const arabic = await call("post", `/quotes/${quoteId}/pdf`, EXEC)
      .send({ version: 1, locale: "ar" })
      .expect(202);
    expect(arabic.body.id).not.toBe(first);
    expect(arabic.body.fileName).toBe(`${quoteNumber}-v1-ar.pdf`);
    expect((await input(arabic.body.id as string)).document.amountInWords).toMatch(/[؀-ۿ]/);

    const letterhead = (await call("get", "/letterhead", OWNER).expect(200)).body.letterhead;
    await call("put", "/letterhead", OWNER)
      .send({ ...letterhead, phone: "044 1234 5678" })
      .expect(200);
    const changed = await call("post", `/quotes/${quoteId}/pdf`, EXEC).send({ version: 1 }).expect(202);
    expect(changed.body.id).not.toBe(first);
    expect((await input(changed.body.id as string)).document.letterhead.phone).toBe("044 1234 5678");
    await call("put", "/letterhead", OWNER).send(letterhead).expect(200);
    // Back to what it was: the first document again.
    expect(
      (await call("post", `/quotes/${quoteId}/pdf`, EXEC).send({ version: 1 }).expect(202)).body.id,
    ).toBe(first);
  });

  it("is downloaded once it is printed, checked against its checksum, and made again when the file is not right", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 a quote");
    const key = await print(first, bytes);
    const ready = await call("get", `/quotes/${quoteId}/pdf/${first}`, DESIGNER).expect(200);
    expect(ready.body).toMatchObject({ status: "ready", bytes: bytes.length, pages: 2, sha256: sha(bytes) });
    const file = await call("get", `/quotes/${quoteId}/pdf/${first}/file`, DESIGNER).buffer(true).expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-disposition"]).toBe(`attachment; filename="${quoteNumber}-v1-en.pdf"`);
    expect(file.headers["cache-control"]).toBe("private, no-store");
    expect(Buffer.compare(file.body as Buffer, Buffer.from(bytes))).toBe(0);
    await call("get", `/quotes/${quoteId}/pdf/${first}/file`, UAE_ADMIN, "test-interiors").expect(404);
    // Asked for again while nothing changed: the stored file, and nothing for the worker to do.
    queued.length = 0;
    expect(
      (await call("post", `/quotes/${quoteId}/pdf`, EXEC).send({ version: 1 }).expect(202)).body,
    ).toMatchObject({ id: first, status: "ready" });
    expect(queued).toEqual([]);

    // The file is not what was stored: it is not handed out, and the document is forgotten so that it is made again.
    await store.put(key, new TextEncoder().encode("%PDF-1.7 something else"), "application/pdf");
    expect(
      (await call("get", `/quotes/${quoteId}/pdf/${first}/file`, EXEC).expect(404)).body.error.code,
    ).toBe("file_missing");
    await call("get", `/quotes/${quoteId}/pdf/${first}`, EXEC).expect(404);
    const again = await call("post", `/quotes/${quoteId}/pdf`, EXEC).send({ version: 1 }).expect(202);
    expect(again.body).toMatchObject({ status: "pending" });
    expect(again.body.id).not.toBe(first);
    expect(queued).toHaveLength(1);
    first = again.body.id as string;
  });

  it("is not started while the queue is down, and its files go with the quote", async () => {
    queueDown = true;
    const refused = await call("post", `/quotes/${quoteId}/pdf`, EXEC)
      .send({ version: 1, locale: "ta" })
      .expect(503);
    queueDown = false;
    expect(refused.body.error.code).toBe("queue_unavailable");
    const tamil = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.quote_documents WHERE quote_id=$1 AND locale='ta'",
      [quoteId],
    );
    expect(tamil.rows).toEqual([{ n: 0 }]);

    const key = await print(first, new TextEncoder().encode("%PDF-1.7 final"));
    expect(store.keys()).toContain(key);
    await call("delete", `/quotes/${quoteId}`, OWNER).expect(200);
    expect(store.keys().filter((k) => k.includes("/quotes/"))).toEqual([]);
    const left = await h.pool.query("SELECT count(*)::int AS n FROM app.quote_documents WHERE quote_id=$1", [
      quoteId,
    ]);
    expect(left.rows).toEqual([{ n: 0 }]);
  });
});
