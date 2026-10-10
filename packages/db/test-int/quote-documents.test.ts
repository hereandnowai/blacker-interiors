import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  failQuoteDocument,
  finishQuoteDocument,
  getQuoteDocument,
  quoteDocumentKeys,
  quoteDocumentToPrint,
  requestQuoteDocument,
} from "../src/quote-documents.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let quote = "";
let version = "";
const hash = (letter: string): string => letter.repeat(64);

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const ask = (tenant: string, locale: string, inputHash: string, input: Record<string, unknown> = { n: 1 }) =>
  db.withTenant(tenant, (tx) =>
    requestQuoteDocument(tx, {
      tenantId: tenant,
      userId: null,
      quoteId: quote,
      versionId: version,
      locale,
      input,
      inputHash,
    }),
  );

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `doc-a-${tag}`],
    [T2, `doc-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Sangeetha')", [T1]);
  const project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'216/4',$2)", [
    T1,
    client,
  ]);
  quote = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,'Q-DOC-1')", [
    T1,
    project,
  ]);
  version = await one(
    "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit) VALUES ($1,$2,1,'INR','ft','sqft')",
    [T1, quote],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("quote documents", () => {
  it("are one per version, language and input: asking again finds the same one", async () => {
    const first = await ask(T1, "en", hash("a"), { total: 100 });
    expect(first.queued).toBe(true);
    expect(first.document).toMatchObject({
      quoteId: quote,
      versionId: version,
      locale: "en",
      status: "pending",
      inputHash: hash("a"),
      objectKey: null,
      pages: null,
    });
    const again = await ask(T1, "en", hash("a"), { total: 100 });
    expect(again).toMatchObject({ queued: false, document: { id: first.document.id, status: "pending" } });
    // Another language, or another input, is another document.
    const arabic = await ask(T1, "ar", hash("a"));
    const changed = await ask(T1, "en", hash("b"));
    expect(new Set([first.document.id, arabic.document.id, changed.document.id]).size).toBe(3);
    // Not from another workspace: the quote is not theirs to print.
    await expect(ask(T2, "en", hash("a"))).rejects.toThrow();
    await expect(ask(T1, "en", "not-a-hash")).rejects.toThrow();
    await expect(ask(T1, "fr", hash("c"))).rejects.toThrow();
  });

  it("are printed once, and replace the earlier ones of the same version and language", async () => {
    const { document: older } = await ask(T1, "en", hash("a"));
    const { document: newer } = await ask(T1, "en", hash("b"));
    const waiting = await db.withTenant(T1, (tx) => quoteDocumentToPrint(tx, older.id));
    expect(waiting).toMatchObject({ id: older.id, input: { total: 100 } });
    expect(await db.withTenant(T2, (tx) => quoteDocumentToPrint(tx, older.id))).toBeNull();

    const finish = (id: string, key: string) =>
      db.withTenant(T1, (tx) =>
        finishQuoteDocument(tx, { id, objectKey: key, sha256: hash("f"), bytes: 1234, pages: 2 }),
      );
    expect(await finish(older.id, "t/q/older.pdf")).toEqual({ done: true, stale: [] });
    expect(await db.withTenant(T1, (tx) => getQuoteDocument(tx, older.id))).toMatchObject({
      status: "ready",
      objectKey: "t/q/older.pdf",
      sha256: hash("f"),
      bytes: 1234,
      pages: 2,
    });
    // Printed already: not printed again, and asking for the same thing hands back the stored file.
    expect(await db.withTenant(T1, (tx) => quoteDocumentToPrint(tx, older.id))).toBeNull();
    expect(await finish(older.id, "t/q/again.pdf")).toEqual({ done: false, stale: [] });
    expect(await ask(T1, "en", hash("a"))).toMatchObject({ queued: false, document: { status: "ready" } });

    // The newer one is printed: the older English one goes, with its file's key handed back; the Arabic one stays.
    expect(await finish(newer.id, "t/q/newer.pdf")).toEqual({ done: true, stale: ["t/q/older.pdf"] });
    expect(await db.withTenant(T1, (tx) => getQuoteDocument(tx, older.id))).toBeNull();
    expect(await db.withTenant(T1, (tx) => quoteDocumentKeys(tx, { quoteId: quote }))).toEqual([
      "t/q/newer.pdf",
    ]);
    expect(
      await db.withTenant(T1, (tx) => quoteDocumentKeys(tx, { quoteId: quote, versionId: version })),
    ).toEqual(["t/q/newer.pdf"]);
    expect(await db.withTenant(T2, (tx) => quoteDocumentKeys(tx, { quoteId: quote }))).toEqual([]);
    expect((await ask(T1, "ar", hash("a"))).document.status).toBe("pending");
  });

  it("that could not be printed say so, and are put back in line when asked for again", async () => {
    const { document } = await ask(T1, "ta", hash("d"));
    expect(await db.withTenant(T2, (tx) => failQuoteDocument(tx, { id: document.id, error: "x" }))).toBe(
      false,
    );
    expect(
      await db.withTenant(T1, (tx) =>
        failQuoteDocument(tx, { id: document.id, error: "browser ".repeat(100) }),
      ),
    ).toBe(true);
    const failed = await db.withTenant(T1, (tx) => getQuoteDocument(tx, document.id));
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toHaveLength(500);
    expect(await db.withTenant(T1, (tx) => failQuoteDocument(tx, { id: document.id, error: "again" }))).toBe(
      false,
    );
    const retried = await ask(T1, "ta", hash("d"));
    expect(retried).toMatchObject({
      queued: true,
      document: { id: document.id, status: "pending", error: null },
    });
  });

  it("are queued again when they have waited so long that their job must be lost", async () => {
    const { document } = await ask(T1, "ar", hash("e"));
    // Asked again a moment later: still the same one, still in line.
    expect(await ask(T1, "ar", hash("e"))).toMatchObject({ queued: false, document: { id: document.id } });
    const again = await db.withTenant(T1, (tx) =>
      requestQuoteDocument(tx, {
        tenantId: T1,
        userId: null,
        quoteId: quote,
        versionId: version,
        locale: "ar",
        input: { n: 1 },
        inputHash: hash("e"),
        staleAfterSeconds: 0,
      }),
    );
    expect(again).toMatchObject({ queued: true, document: { id: document.id, status: "pending" } });
  });

  it("go with their version", async () => {
    await pool.query("DELETE FROM app.quote_versions WHERE id=$1", [version]);
    const left = await pool.query("SELECT count(*)::int AS n FROM app.quote_documents WHERE tenant_id=$1", [
      T1,
    ]);
    expect(left.rows).toEqual([{ n: 0 }]);
  });
});
