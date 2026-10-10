import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  deleteDocuments,
  documentKey,
  documentToPrint,
  failDocument,
  finishDocument,
  getDocument,
  requestDocument,
} from "../src/documents.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const CONTRACT = randomUUID();
const OTHER = randomUUID();
const hash = (letter: string): string => letter.repeat(64);

const ask = (
  tenant: string,
  locale: string,
  inputHash: string,
  o: { entityId?: string; input?: Record<string, unknown>; staleAfterSeconds?: number } = {},
) =>
  db.withTenant(tenant, (tx) =>
    requestDocument(tx, {
      tenantId: tenant,
      userId: null,
      kind: "contract",
      entityId: o.entityId ?? CONTRACT,
      locale,
      input: o.input ?? { n: 1 },
      inputHash,
      ...(o.staleAfterSeconds === undefined ? {} : { staleAfterSeconds: o.staleAfterSeconds }),
    }),
  );
const finish = (id: string, key: string, tenant = T1) =>
  db.withTenant(tenant, (tx) =>
    finishDocument(tx, { id, objectKey: key, sha256: hash("f"), bytes: 1234, pages: 2 }),
  );

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `docs-a-${tag}`],
    [T2, `docs-b-${tag}`],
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

describe("printed documents", () => {
  it("are one per thing, language and input: asking again finds the same one", async () => {
    const first = await ask(T1, "en", hash("a"), { input: { total: 100 } });
    expect(first.queued).toBe(true);
    expect(first.document).toMatchObject({
      kind: "contract",
      entityId: CONTRACT,
      locale: "en",
      status: "pending",
      inputHash: hash("a"),
      objectKey: null,
      pages: null,
    });
    expect(await ask(T1, "en", hash("a"))).toMatchObject({
      queued: false,
      document: { id: first.document.id },
    });
    // Another language, another input, or another contract is another document.
    const ids = new Set([
      first.document.id,
      (await ask(T1, "ar", hash("a"))).document.id,
      (await ask(T1, "en", hash("b"))).document.id,
      (await ask(T1, "en", hash("a"), { entityId: OTHER })).document.id,
    ]);
    expect(ids.size).toBe(4);
    const waiting = await db.withTenant(T1, (tx) => documentToPrint(tx, first.document.id));
    expect(waiting?.input).toEqual({ total: 100 });
  });

  it("cannot be seen or changed from another workspace", async () => {
    const { document } = await ask(T1, "en", hash("a"));
    expect(await db.withTenant(T2, (tx) => getDocument(tx, document.id))).toBeNull();
    expect(await db.withTenant(T2, (tx) => documentToPrint(tx, document.id))).toBeNull();
    expect(await finish(document.id, "k", T2)).toEqual({ done: false, stale: [] });
    expect(await db.withTenant(T2, (tx) => failDocument(tx, { id: document.id, error: "x" }))).toBe(false);
    expect(
      await db.withTenant(T2, (tx) => deleteDocuments(tx, { kind: "contract", entityId: CONTRACT })),
    ).toEqual([]);
    expect((await db.withTenant(T1, (tx) => getDocument(tx, document.id)))?.status).toBe("pending");
    // The same contract id in another workspace is a document of its own.
    expect((await ask(T2, "en", hash("a"))).document.id).not.toBe(document.id);
  });

  it("become ready once, and replace what was printed before them for the same thing and language", async () => {
    const older = (await ask(T1, "en", hash("a"))).document;
    const key = documentKey(T1, "contract", CONTRACT, older.id);
    expect(key).toBe(`tenants/${T1}/contracts/${CONTRACT}/${older.id}.pdf`);
    expect(await finish(older.id, key)).toEqual({ done: true, stale: [] });
    expect(await db.withTenant(T1, (tx) => getDocument(tx, older.id))).toMatchObject({
      status: "ready",
      objectKey: key,
      sha256: hash("f"),
      bytes: 1234,
      pages: 2,
    });
    expect(await finish(older.id, key)).toEqual({ done: false, stale: [] });
    expect(await db.withTenant(T1, (tx) => documentToPrint(tx, older.id))).toBeNull();

    // The contract changed: a newer document of the same language takes the older one's place.
    const newer = (await ask(T1, "en", hash("b"))).document;
    const done = await finish(newer.id, documentKey(T1, "contract", CONTRACT, newer.id));
    expect(done).toEqual({ done: true, stale: [key] });
    expect(await db.withTenant(T1, (tx) => getDocument(tx, older.id))).toBeNull();
    // Other languages and other contracts are left alone.
    expect((await ask(T1, "ar", hash("a"))).queued).toBe(false);
    expect((await ask(T1, "en", hash("a"), { entityId: OTHER })).queued).toBe(false);
  });

  it("can fail, be asked for again, and be queued again when their job must be lost", async () => {
    const { document } = await ask(T1, "ta", hash("c"));
    expect(
      await db.withTenant(T1, (tx) => failDocument(tx, { id: document.id, error: "boom ".repeat(200) })),
    ).toBe(true);
    const failed = await db.withTenant(T1, (tx) => getDocument(tx, document.id));
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed?.error).toHaveLength(500);
    expect(await ask(T1, "ta", hash("c"))).toMatchObject({
      queued: true,
      document: { id: document.id, status: "pending", error: null },
    });
    expect((await ask(T1, "ta", hash("c"))).queued).toBe(false);
    expect((await ask(T1, "ta", hash("c"), { staleAfterSeconds: 0 })).queued).toBe(true);
  });

  it("go when the thing they are of goes, and say where their files were", async () => {
    const ready = (await ask(T1, "en", hash("d"), { entityId: OTHER })).document;
    await finish(ready.id, "tenants/x/contracts/y/z.pdf");
    // One document alone (its file turned out to be gone), then all the rest.
    expect(
      await db.withTenant(T1, (tx) =>
        deleteDocuments(tx, { kind: "contract", entityId: OTHER, id: ready.id }),
      ),
    ).toEqual(["tenants/x/contracts/y/z.pdf"]);
    expect(await db.withTenant(T1, (tx) => getDocument(tx, ready.id))).toBeNull();
    const again = (await ask(T1, "en", hash("e"), { entityId: OTHER })).document;
    await finish(again.id, "tenants/x/contracts/y/w.pdf");
    await ask(T1, "ar", hash("e"), { entityId: OTHER });
    expect(
      await db.withTenant(T1, (tx) => deleteDocuments(tx, { kind: "contract", entityId: OTHER })),
    ).toEqual(["tenants/x/contracts/y/w.pdf"]);
    const left = await pool.query(
      "SELECT count(*)::int AS n FROM app.documents WHERE tenant_id=$1 AND entity_id=$2",
      [T1, OTHER],
    );
    expect(left.rows).toEqual([{ n: 0 }]);
    // The first contract's documents are still there.
    const kept = await pool.query(
      "SELECT count(*)::int AS n FROM app.documents WHERE tenant_id=$1 AND entity_id=$2",
      [T1, CONTRACT],
    );
    expect(kept.rows[0].n).toBeGreaterThan(0);
  });
});
