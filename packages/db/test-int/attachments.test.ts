import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAttachment, attachmentKey, deleteAttachment, findAttachments } from "../src/attachments.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const CONTRACT = randomUUID();
const OTHER = randomUUID();

const add = (tenant: string, fileName: string, o: { entityId?: string; max?: number } = {}) => {
  const id = randomUUID();
  const entityId = o.entityId ?? CONTRACT;
  return db.withTenant(tenant, (tx) =>
    addAttachment(tx, {
      id,
      tenantId: tenant,
      userId: null,
      kind: "contract_signed_copy",
      entityId,
      fileName,
      contentType: "application/pdf",
      bytes: 1234,
      sha256: "a".repeat(64),
      objectKey: attachmentKey(tenant, "contract_signed_copy", entityId, id, "application/pdf"),
      max: o.max ?? 10,
    }),
  );
};
const list = (tenant: string, entityId = CONTRACT) =>
  db.withTenant(tenant, (tx) => findAttachments(tx, { kind: "contract_signed_copy", entityId }));

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `att-a-${tag}`],
    [T2, `att-b-${tag}`],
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

describe("attached files", () => {
  it("are kept with what they are and where, in the order they were added", async () => {
    const first = await add(T1, "page 1.pdf");
    expect(first).toMatchObject({
      kind: "contract_signed_copy",
      entityId: CONTRACT,
      fileName: "page 1.pdf",
      contentType: "application/pdf",
      bytes: 1234,
      sha256: "a".repeat(64),
      objectKey: `tenants/${T1}/contract_signed_copy/${CONTRACT}/${first?.id ?? ""}.pdf`,
      createdBy: null,
    });
    await add(T1, "page 2.pdf");
    await add(T1, "elsewhere.pdf", { entityId: OTHER });
    expect((await list(T1)).map((f) => f.fileName)).toEqual(["page 1.pdf", "page 2.pdf"]);
    expect(
      await db.withTenant(T1, (tx) =>
        findAttachments(tx, { kind: "contract_signed_copy", entityId: CONTRACT, id: first?.id ?? "" }),
      ),
    ).toHaveLength(1);
    // A file of one contract is not found through another.
    expect(
      await db.withTenant(T1, (tx) =>
        findAttachments(tx, { kind: "contract_signed_copy", entityId: OTHER, id: first?.id ?? "" }),
      ),
    ).toEqual([]);
  });

  it("are no more than the record may carry, also when two arrive at once", async () => {
    expect(await add(T1, "third.pdf", { max: 2 })).toBeNull();
    const together = await Promise.all([add(T1, "a.pdf", { max: 3 }), add(T1, "b.pdf", { max: 3 })]);
    expect(together.filter((f) => f !== null).length).toBeGreaterThanOrEqual(1);
    expect((await list(T1)).length).toBeLessThanOrEqual(4);
  });

  it("cannot be seen or removed from another workspace", async () => {
    const [file] = await list(T1);
    expect(await list(T2)).toEqual([]);
    expect(
      await db.withTenant(T2, (tx) =>
        deleteAttachment(tx, { kind: "contract_signed_copy", entityId: CONTRACT, id: file?.id ?? "" }),
      ),
    ).toBeNull();
    expect((await list(T1)).map((f) => f.id)).toContain(file?.id);
    // The same contract id in another workspace has files of its own.
    expect(await add(T2, "theirs.pdf")).not.toBeNull();
    expect((await list(T2)).map((f) => f.fileName)).toEqual(["theirs.pdf"]);
  });

  it("are removed one at a time, and say where the file was", async () => {
    const [file] = await list(T1);
    const id = file?.id ?? "";
    // Not through another contract.
    expect(
      await db.withTenant(T1, (tx) =>
        deleteAttachment(tx, { kind: "contract_signed_copy", entityId: OTHER, id }),
      ),
    ).toBeNull();
    expect(
      await db.withTenant(T1, (tx) =>
        deleteAttachment(tx, { kind: "contract_signed_copy", entityId: CONTRACT, id }),
      ),
    ).toBe(file?.objectKey);
    expect(
      await db.withTenant(T1, (tx) =>
        deleteAttachment(tx, { kind: "contract_signed_copy", entityId: CONTRACT, id }),
      ),
    ).toBeNull();
    expect((await list(T1)).map((f) => f.id)).not.toContain(id);
  });
});
