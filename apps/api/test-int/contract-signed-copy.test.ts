import { createHash } from "node:crypto";
import { ATTACHMENTS_MAX, UPLOAD_MAX_BYTES } from "@designos/config";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "copy-manager@blacker.example";
const EXEC = "copy-exec@blacker.example";
const OUTSIDER = "copy-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";
let contractId = "";
const store = createMemoryStore();

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
/** Sends a file as the body, the way the web app does. */
const upload = (
  email: string,
  bytes: Buffer,
  o: { name?: string; type?: string; id?: string; tenant?: string } = {},
) =>
  call("post", `/contracts/${o.id ?? contractId}/signed-copies`, email, o.tenant ?? "blacker")
    .set("Content-Type", o.type ?? "application/pdf")
    .set("X-File-Name", encodeURIComponent(o.name ?? "signed contract.pdf"))
    .send(bytes);

/** A contract from an accepted quote of 1,180.00; signed unless told otherwise. */
async function contract(signed = true): Promise<string> {
  const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
  const id = made.body.id as string;
  await call("put", `/quotes/${id}`, EXEC)
    .send({
      title: "Bedroom works",
      issueDate: day(0),
      validUntil: day(15),
      rounding: "none",
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "1000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${id}/issue`, EXEC).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${id}/accept`, EXEC).send({ version: 1 }).expect(200);
  const c = await call("post", `/quotes/${id}/contract`, EXEC).send({}).expect(201);
  if (signed)
    await call("post", `/contracts/${c.body.id as string}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
  return c.body.id as string;
}

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(STORAGE).useValue(store) });
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Copy Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Copy 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
  contractId = await contract();
});

afterAll(async () => {
  await h.close();
});

describe("the signed copy of a contract", () => {
  let fileId = "";

  it("is attached to a signed contract by someone who may approve, and kept with its checksum", async () => {
    const before = await call("get", `/contracts/${contractId}`, MANAGER).expect(200);
    expect(before.body.signedCopies).toEqual([]);
    expect(before.body.actions).toEqual(["attach"]);
    expect((await call("get", `/contracts/${contractId}`, EXEC).expect(200)).body.actions).toEqual([]);

    await upload(EXEC, PDF).expect(403);
    await upload(OUTSIDER, PDF).expect(403);
    await upload(UAE_ADMIN, PDF, { tenant: "test-interiors" }).expect(404);
    const done = await upload(MANAGER, PDF, { name: "C:\\scans\\Signed contract.PDF" }).expect(201);
    expect(done.body.signedCopies).toHaveLength(1);
    const copy = done.body.signedCopies[0] as { id: string; uploadedAt: string };
    fileId = copy.id;
    expect(copy).toMatchObject({
      fileName: "Signed contract.pdf",
      contentType: "application/pdf",
      bytes: PDF.length,
      sha256: sha(PDF),
      uploadedBy: "Mani Manager",
    });
    expect(Date.now() - new Date(copy.uploadedAt).getTime()).toBeLessThan(60_000);
    // In the store under the workspace and the contract, exactly as it was sent.
    const key = store.keys().find((k) => k.includes(fileId));
    expect(key).toMatch(
      new RegExp(`^tenants/[0-9a-f-]{36}/contract_signed_copy/${contractId}/${fileId}\\.pdf$`),
    );
    expect(Buffer.compare(Buffer.from((await store.get(key ?? ""))?.body ?? []), PDF)).toBe(0);

    // The audit event keeps the contract as it stood afterwards, file and checksum included.
    const audit = await h.pool.query(
      "SELECT action, after FROM app.audit_events WHERE entity_type='contract_signed_copy' AND entity_id=$1",
      [contractId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].action).toContain("POST");
    expect(audit.rows[0].after.signedCopies).toMatchObject([{ id: fileId, sha256: sha(PDF) }]);
  });

  it("is a PDF, a JPEG or a PNG by its first bytes, whatever it is called or claims to be", async () => {
    // A photograph sent as a PDF is kept as the photograph it is.
    const photo = await upload(MANAGER, JPEG, { name: "page 2.pdf", type: "application/pdf" }).expect(201);
    expect(photo.body.signedCopies[1]).toMatchObject({ fileName: "page 2.jpg", contentType: "image/jpeg" });
    // A web page called a PDF is refused, and nothing of it is kept.
    const kept = store.keys().length;
    const page = await upload(MANAGER, Buffer.from("<html><script>alert(1)</script></html>")).expect(400);
    expect(page.body.error.code).toBe("file_kind");
    const empty = await call("post", `/contracts/${contractId}/signed-copies`, MANAGER)
      .set("Content-Type", "application/pdf")
      .expect(400);
    expect(empty.body.error.code).toBe("file_missing");
    // JSON is not a file.
    const json = await call("post", `/contracts/${contractId}/signed-copies`, MANAGER)
      .send({ data: PDF.toString("base64") })
      .expect(400);
    expect(json.body.error.code).toBe("file_missing");
    expect(store.keys()).toHaveLength(kept);
    // Larger than a file may be: refused before anything is read into the app.
    const huge = await upload(MANAGER, Buffer.concat([PDF, Buffer.alloc(UPLOAD_MAX_BYTES)])).expect(413);
    expect(huge.body.error.code).toBe("too_large");
    expect(store.keys()).toHaveLength(kept);
    // The same for JSON that is too large or is not JSON at all: the sender's mistake, said as such.
    const big = await call("post", "/clients", MANAGER)
      .send({ kind: "individual", name: "x".repeat(2_100_000) })
      .expect(413);
    expect(big.body.error.code).toBe("too_large");
    const broken = await call("post", "/clients", MANAGER)
      .set("Content-Type", "application/json")
      .send('{"kind": "individual", "name": ')
      .expect(400);
    expect(broken.body.error.code).toBe("bad_request");
  });

  it("is read by whoever sees the contract, exactly as it was attached", async () => {
    const file = await call("get", `/contracts/${contractId}/signed-copies/${fileId}/file`, EXEC)
      .buffer(true)
      .expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-disposition"]).toContain('attachment; filename="Signed contract.pdf"');
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    await call("get", `/contracts/${contractId}/signed-copies/${fileId}/file`, OUTSIDER).expect(404);
    await call(
      "get",
      `/contracts/${contractId}/signed-copies/${fileId}/file`,
      UAE_ADMIN,
      "test-interiors",
    ).expect(404);
    // Not through another contract.
    const other = await contract();
    await call("get", `/contracts/${other}/signed-copies/${fileId}/file`, EXEC).expect(404);
    await call("delete", `/contracts/${other}/signed-copies/${fileId}`, MANAGER).expect(404);

    // A stored file that has changed is reported, not handed out, and its record stays.
    const key = store.keys().find((k) => k.includes(fileId)) ?? "";
    await store.put(key, Buffer.from("%PDF-1.7 something else"), "application/pdf");
    const damaged = await call("get", `/contracts/${contractId}/signed-copies/${fileId}/file`, EXEC).expect(
      409,
    );
    expect(damaged.body.error.code).toBe("file_damaged");
    expect((await call("get", `/contracts/${contractId}`, EXEC).expect(200)).body.signedCopies).toHaveLength(
      2,
    );
    await store.put(key, PDF, "application/pdf");
  });

  it("belongs to a signed contract only, and a contract carries a handful of files at most", async () => {
    const draft = await contract(false);
    const early = await upload(MANAGER, PDF, { id: draft }).expect(409);
    expect(early.body.error.code).toBe("contract_not_signed");
    const full = await contract();
    for (let n = 0; n < ATTACHMENTS_MAX; n += 1)
      await upload(MANAGER, PDF, { id: full, name: `page ${String(n + 1)}.pdf` }).expect(201);
    const kept = store.keys().length;
    const more = await upload(MANAGER, PDF, { id: full }).expect(409);
    expect(more.body.error.code).toBe("too_many_files");
    expect(store.keys()).toHaveLength(kept);
  });

  it("can be removed by someone who may approve; the file goes, the audit log remembers", async () => {
    await call("delete", `/contracts/${contractId}/signed-copies/${fileId}`, EXEC).expect(403);
    const after = await call("delete", `/contracts/${contractId}/signed-copies/${fileId}`, MANAGER).expect(
      200,
    );
    expect((after.body.signedCopies as { fileName: string }[]).map((c) => c.fileName)).toEqual([
      "page 2.jpg",
    ]);
    expect(store.keys().some((k) => k.includes(fileId))).toBe(false);
    await call("get", `/contracts/${contractId}/signed-copies/${fileId}/file`, EXEC).expect(404);
    await call("delete", `/contracts/${contractId}/signed-copies/${fileId}`, MANAGER).expect(404);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='contract_signed_copy' AND entity_id=$1 ORDER BY created_at",
      [contractId],
    );
    expect(audit.rows.map((r) => (r.action as string).split(" ")[0])).toEqual(["POST", "POST", "DELETE"]);
  });
});
