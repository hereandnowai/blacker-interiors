import { createHash, randomUUID } from "node:crypto";
import { createDb, seed } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import type { QuoteDocumentInput } from "@designos/pdf-templates";
import pg from "pg";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countPdfPages, createChromiumPrinter, type PdfPrinter } from "../src/pdf-printer.js";
import { NotCommittedYetError } from "../src/processors.js";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database and Playwright's Chromium (`pnpm --filter @designos/worker exec playwright-core install chromium`).
// The job is called through `dispatch`, exactly as the queue calls it; the object store is the in-memory one.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const store = createMemoryStore();
const printer = createChromiumPrinter();
const RUN = String(Date.now()).slice(-7);
let tenantId = "";
let quoteId = "";
let versionId = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const document = (over: Partial<QuoteDocumentInput> = {}): QuoteDocumentInput => ({
  locale: "en",
  letterhead: {
    name: "Blacker Interiors",
    logo: null,
    bandColour: "#efe3d5",
    footerColour: "#7a4a2e",
    address: "#685, 2nd floor, P.H.Road, Chennai",
    phone: "9884225678",
    email: null,
    website: "www.blacker.example",
    signatoryName: "K. Kulasekaran",
    signatoryTitle: "Proprietor",
  },
  to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai"] },
  number: "Q-2026-0007",
  title: "Revised Estimate as per design",
  versionNo: 1,
  final: true,
  currency: "INR",
  issueDate: "2026-10-01",
  validUntil: "2026-10-16",
  reference: "216/4",
  notes: null,
  sections: [
    {
      serial: 1,
      title: "Kitchen",
      discountMinor: 0,
      subtotalMinor: 6792500,
      lines: [
        {
          serial: null,
          description: "Loft",
          kind: "measured",
          width: "26",
          height: "2.75",
          depth: "2",
          quantity: "71.5",
          unit: "sqft",
          rate: "950.00",
          amountMinor: 6792500,
        },
      ],
    },
  ],
  totals: {
    grossMinor: 6792500,
    discountMinor: 0,
    totalMinor: 6792500,
    roundedMinor: 6792500,
    payableMinor: 8015150,
    payableRoundedMinor: 8015200,
    payableRoundingDifferenceMinor: 50,
  },
  tax: {
    pricesIncludeTax: false,
    groups: [
      {
        components: [
          { name: "CGST", rate: "9", amountMinor: 611325 },
          { name: "SGST", rate: "9", amountMinor: 611325 },
        ],
      },
    ],
  },
  amountInWords: "Eighty thousand one hundred and fifty-two rupees only",
  schedule: [{ label: "Main advance", percent: "100", amountMinor: 8015200 }],
  materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
  terms: [{ heading: "Taxes", items: ["GST 18% EXTRA as applicable."] }],
  ...over,
});

/** A document waiting to be printed, as the API leaves it. */
async function waiting(
  input: { document: QuoteDocumentInput; logo: { key: string; sha256: string; contentType: string } | null },
  tag = randomUUID(),
): Promise<string> {
  return one(
    "INSERT INTO app.quote_documents(tenant_id,quote_id,version_id,locale,input,input_hash) VALUES ($1,$2,$3,$4,$5::jsonb,$6)",
    [tenantId, quoteId, versionId, input.document.locale, JSON.stringify(input), sha(Buffer.from(tag))],
  );
}
const row = async (id: string) =>
  (
    await pool.query(
      "SELECT status, object_key, sha256, bytes, pages, error FROM app.quote_documents WHERE id=$1",
      [id],
    )
  ).rows[0] as
    | {
        status: string;
        object_key: string | null;
        sha256: string | null;
        bytes: number | null;
        pages: number | null;
        error: string | null;
      }
    | undefined;
const print = (documentId: string, o: { pdf?: PdfPrinter | null; lastAttempt?: boolean } = {}) =>
  dispatch(
    { db, storage: store, pdf: o.pdf === undefined ? printer : o.pdf },
    "quote-pdf",
    { tenantId, documentId },
    { lastAttempt: o.lastAttempt ?? true },
  );
const textOf = async (bytes: Uint8Array): Promise<string> => {
  const { text } = await extractText(await getDocumentProxy(Uint8Array.from(bytes)), { mergePages: true });
  return text.replace(/\s+/g, " ");
};

beforeAll(async () => {
  await seed(urls.platform);
  tenantId = (await pool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0].id as string;
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
    tenantId,
    `Pdf ${RUN}`,
  ]);
  const project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    tenantId,
    `Pdf ${RUN}`,
    client,
  ]);
  quoteId = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,$3)", [
    tenantId,
    project,
    `P-${RUN}`,
  ]);
  versionId = await one(
    "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit) VALUES ($1,$2,1,'INR','ft','sqft')",
    [tenantId, quoteId],
  );
});

afterAll(async () => {
  await printer.close();
  await pool.query("DELETE FROM app.quotes WHERE id=$1", [quoteId]);
  await db.close();
  await pool.end();
});

describe("quote-pdf", () => {
  it("prints a waiting document, stores it with its checksum, and the PDF says what the quote says", async () => {
    const id = await waiting({ document: document(), logo: null });
    const result = await print(id);
    expect(result).toMatchObject({ status: "printed" });
    const pages = (result as { pages: number }).pages;
    expect(pages).toBeGreaterThanOrEqual(1);
    const done = await row(id);
    const key = `tenants/${tenantId}/quotes/${quoteId}/${id}.pdf`;
    expect(done).toMatchObject({ status: "ready", object_key: key, pages, error: null });
    const file = await store.get(key);
    if (!file) throw new Error("the file was not stored");
    expect(file.contentType).toBe("application/pdf");
    expect(Buffer.from(file.body.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(done?.sha256).toBe(sha(file.body));
    expect(done?.bytes).toBe(file.body.length);
    expect(countPdfPages(file.body)).toBe(pages);

    const text = await textOf(file.body);
    expect(text).toContain("BLACKER INTERIORS"); // the name in type, as there is no logo
    expect(text).toContain("Mrs. Sangeetha");
    expect(text).toContain("Q-2026-0007");
    expect(text).toContain("1 October 2026");
    expect(text).toContain("Revised Estimate as per design");
    expect(text).toMatch(/Loft 26 2\.75 2 71\.5 sq\.ft 950 ₹67,925/);
    expect(text).toContain("CGST 9%");
    expect(text).toContain("₹80,152");
    expect(text).toContain("Eighty thousand one hundred and fifty-two rupees only");
    expect(text).toContain("GST 18% EXTRA as applicable.");
    expect(text).toContain("K. Kulasekaran");
    expect(text).toContain(`Page 1 of ${String(pages)}`);
    expect(text).not.toContain("Draft");

    // Printed already: a second delivery of the same job does nothing.
    expect(await print(id)).toEqual({ status: "skipped" });
  }, 60_000);

  it("prints Arabic right to left with its own letters, a draft with Draft across it, and the logo from the store", async () => {
    const logoKey = `tenants/${tenantId}/letterhead/logo-test.png`;
    await store.put(logoKey, PNG, "image/png");
    const id = await waiting({
      document: document({ locale: "ar", final: false, currency: "AED", tax: null }),
      logo: { key: logoKey, sha256: sha(PNG), contentType: "image/png" },
    });
    expect(await print(id)).toMatchObject({ status: "printed" });
    const done = await row(id);
    const file = await store.get(done?.object_key ?? "");
    if (!file) throw new Error("the file was not stored");
    const text = await textOf(file.body);
    expect(text).toMatch(/[؀-ۿ]{3,}/); // Arabic words, drawn with an Arabic font
    expect(text).toContain("Mrs. Sangeetha");
    expect(text).toContain("Q-2026-0007");
    // The picture is in the file, and the name is not set in type next to it.
    expect(Buffer.from(file.body).toString("latin1")).toMatch(/\/Subtype\s*\/Image/);
    expect(text).not.toContain("BLACKER INTERIORS");

    // A logo that is no longer what the document was made with is left out, and the name stands in.
    const stale = await waiting({
      document: document(),
      logo: { key: logoKey, sha256: "0".repeat(64), contentType: "image/png" },
    });
    const warnings: string[] = [];
    await dispatch(
      { db, storage: store, pdf: printer, warn: (_details, message) => warnings.push(message) },
      "quote-pdf",
      { tenantId, documentId: stale },
    );
    const plain = await store.get((await row(stale))?.object_key ?? "");
    expect(await textOf(plain?.body ?? new Uint8Array())).toContain("BLACKER INTERIORS");
    expect(warnings).toEqual(["quote pdf: the logo is not in the store"]);
  }, 60_000);

  it("runs to more pages when the quote is long, and numbers them", async () => {
    const base = document();
    const kitchen = base.sections[0];
    if (!kitchen) throw new Error("no section");
    const id = await waiting({
      document: document({
        sections: Array.from({ length: 14 }, (_, i) => ({
          ...kitchen,
          serial: i + 1,
          title: `Room ${String(i + 1)}`,
          lines: Array.from({ length: 9 }, () => kitchen.lines[0]).filter((l) => l !== undefined),
        })),
      }),
      logo: null,
    });
    const result = (await print(id)) as { pages: number };
    expect(result.pages).toBeGreaterThan(2);
    const file = await store.get((await row(id))?.object_key ?? "");
    const text = await textOf(file?.body ?? new Uint8Array());
    expect(text).toContain(`Page 1 of ${String(result.pages)}`);
    expect(text).toContain(`Page ${String(result.pages)} of ${String(result.pages)}`);
    expect(text).toContain("Room 14");
  }, 60_000);

  it("replaces what was printed earlier for the same version and language, file and all", async () => {
    const before = await pool.query(
      "SELECT id, object_key FROM app.quote_documents WHERE version_id=$1 AND locale='en' AND status='ready'",
      [versionId],
    );
    expect(before.rows.length).toBeGreaterThan(0);
    const id = await waiting({ document: document({ notes: "A later print." }), logo: null });
    expect(await print(id)).toMatchObject({ status: "printed" });
    const after = await pool.query("SELECT id FROM app.quote_documents WHERE version_id=$1 AND locale='en'", [
      versionId,
    ]);
    expect(after.rows.map((r) => r.id as string)).toEqual([id]);
    for (const old of before.rows) expect(await store.get(old.object_key as string)).toBeNull();
    // The Arabic one is another language: it stays.
    const arabic = await pool.query(
      "SELECT count(*)::int AS n FROM app.quote_documents WHERE version_id=$1 AND locale='ar'",
      [versionId],
    );
    expect(arabic.rows).toEqual([{ n: 1 }]);
  }, 60_000);

  it("is tried again when printing fails, and marked as failed after the last try", async () => {
    const broken: PdfPrinter = {
      print: () => Promise.reject(new Error("browser crashed")),
      picture: () => Promise.reject(new Error("browser crashed")),
      close: () => Promise.resolve(),
    };
    const id = await waiting({ document: document({ notes: "Never printed." }), logo: null });
    await expect(print(id, { pdf: broken, lastAttempt: false })).rejects.toThrow("browser crashed");
    expect(await row(id)).toMatchObject({ status: "pending", error: null });
    expect(await print(id, { pdf: broken, lastAttempt: true })).toEqual({ status: "failed" });
    expect(await row(id)).toMatchObject({ status: "failed", error: "browser crashed", object_key: null });
    // A worker without a printer or a store gives up the same way, and says why.
    const other = await waiting({ document: document({ notes: "No printer." }), logo: null });
    expect(await print(other, { pdf: null })).toEqual({ status: "failed" });
    expect((await row(other))?.error).toBe("The worker has no object store or no printer");
    // Nothing of these was stored.
    expect(store.keys().filter((key) => key.includes(id) || key.includes(other))).toEqual([]);
  });

  it("waits for a document whose row is not committed yet, and is tried again while it is missing", async () => {
    // The API queues the job inside the transaction that makes the row: a quick worker is here first.
    const late = randomUUID();
    const input = { document: document({ notes: "Late." }), logo: null };
    const arrives = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        pool
          .query(
            "INSERT INTO app.quote_documents(id,tenant_id,quote_id,version_id,locale,input,input_hash) VALUES ($1,$2,$3,$4,'en',$5::jsonb,$6)",
            [late, tenantId, quoteId, versionId, JSON.stringify(input), sha(Buffer.from(late))],
          )
          .then(() => {
            resolve();
          }, reject);
      }, 50);
    });
    expect(await print(late, { lastAttempt: false })).toMatchObject({ status: "printed" });
    await arrives;
    expect((await row(late))?.status).toBe("ready");
    // Still missing after a moment: the queue tries again; the last attempt takes it that nothing is coming.
    const never = randomUUID();
    await expect(print(never, { lastAttempt: false })).rejects.toBeInstanceOf(NotCommittedYetError);
    expect(await print(never)).toEqual({ status: "skipped" });
    // One that was printed already is not waited for.
    const began = Date.now();
    expect(await print(late, { lastAttempt: false })).toEqual({ status: "skipped" });
    expect(Date.now() - began).toBeLessThan(250);
  });

  it("does nothing for a document that is not there, and refuses a job that does not say which", async () => {
    expect(await print(randomUUID())).toEqual({ status: "skipped" });
    await expect(dispatch({ db }, "quote-pdf", { tenantId })).rejects.toBeInstanceOf(InvalidJobError);
    // Another workspace cannot have this workspace's document printed.
    const uae = (await pool.query("SELECT id FROM platform.tenants WHERE slug='test-interiors'")).rows[0]
      .id as string;
    const id = await waiting({ document: document({ notes: "Mine." }), logo: null });
    expect(
      await dispatch({ db, storage: store, pdf: printer }, "quote-pdf", { tenantId: uae, documentId: id }),
    ).toEqual({
      status: "skipped",
    });
    expect((await row(id))?.status).toBe("pending");
  });
});
