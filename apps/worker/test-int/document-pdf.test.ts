import { createHash, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { createDb, seed } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import type {
  ChangeOrderDocumentInput,
  ContractDocumentInput,
  DeckDocumentInput,
  IndicativeDeckInput,
  HandoverDocumentInput,
  InvoiceDocumentInput,
  PurchaseOrderDocumentInput,
  ReceiptDocumentInput,
} from "@designos/pdf-templates";
import pg from "pg";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countPdfPages, createChromiumPrinter, type PdfPrinter } from "../src/pdf-printer.js";
import { NotCommittedYetError } from "../src/processors.js";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const store = createMemoryStore();
const printer = createChromiumPrinter();
const CONTRACT = randomUUID();
const INVOICE = randomUUID();
let tenantId = "";

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** A real PNG of one colour, of any size: enough of a picture for a browser to read and to make smaller. */
function pngOf(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // eight bits a channel, red green blue
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => line));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The reference estimate as a contract: 21,27,968 with central and state tax, 60 / 30 / 10. */
const contract = (over: Partial<ContractDocumentInput> = {}): ContractDocumentInput => ({
  locale: "en",
  letterhead: {
    name: "Blacker Interiors",
    logo: null,
    bandColour: "#efe3d5",
    footerColour: "#7a4a2e",
    address: "#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.",
    phone: "9884225678",
    email: null,
    website: null,
    signatoryName: "K. Kulasekaran",
    signatoryTitle: "Proprietor",
  },
  to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai"] },
  number: "C-2026-0001",
  title: "Interiors for 216/4",
  date: "2026-10-10",
  quoteNumber: "Q-2026-0007",
  final: true,
  currency: "INR",
  sections: [
    { heading: "Parties", clauses: ['Between Blacker Interiors ("the Company") and Mrs. Sangeetha.'] },
    { heading: "Scope of work", clauses: ["The works described in quote Q-2026-0007."] },
  ],
  value: {
    taxableMinor: 180336250,
    components: [
      { name: "CGST", rate: "9", amountMinor: 16230263 },
      { name: "SGST", rate: "9", amountMinor: 16230262 },
    ],
    roundingMinor: 25,
    totalMinor: 212796800,
  },
  amountInWords: "Twenty-one lakh twenty-seven thousand nine hundred and sixty-eight rupees only",
  schedule: [
    { label: "Main advance", percent: "60", amountMinor: 127678080 },
    { label: "After dispatch of materials from the factory", percent: "30", amountMinor: 63839040 },
    { label: "Within 2 days of completion", percent: "10", amountMinor: 21279680 },
  ],
  retentionPercent: null,
  signed: null,
  ...over,
});

/** A document waiting to be printed, as the API leaves it. */
async function waiting(
  document: ContractDocumentInput,
  o: { logo?: { key: string; sha256: string; contentType: string } | null; tag?: string } = {},
): Promise<string> {
  const made = await pool.query(
    "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'contract',$2,$3,$4::jsonb,$5) RETURNING id",
    [
      tenantId,
      CONTRACT,
      document.locale,
      JSON.stringify({ document, logo: o.logo ?? null }),
      sha(Buffer.from(o.tag ?? randomUUID())),
    ],
  );
  return made.rows[0].id as string;
}
const row = async (id: string) =>
  (
    await pool.query(
      "SELECT status, object_key, sha256, bytes, pages, error FROM app.documents WHERE id=$1",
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
    "document-pdf",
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
});

afterAll(async () => {
  await printer.close();
  await pool.query("DELETE FROM app.documents WHERE entity_id IN ($1,$2)", [CONTRACT, INVOICE]);
  await db.close();
  await pool.end();
});

describe("document-pdf", () => {
  it("prints a waiting contract, stores it with its checksum, and the PDF says what the contract says", async () => {
    const id = await waiting(contract());
    const result = await print(id);
    expect(result).toMatchObject({ status: "printed" });
    const pages = (result as { pages: number }).pages;
    const done = await row(id);
    const key = `tenants/${tenantId}/contracts/${CONTRACT}/${id}.pdf`;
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
    expect(text).toContain("Contract no.: C-2026-0001");
    expect(text).toContain("10 October 2026");
    expect(text).toContain("AGREEMENT");
    expect(text).toContain("1. Parties");
    expect(text).toMatch(/2\.1\s+The works described in quote Q-2026-0007\./);
    expect(text).toContain("₹18,03,362.50");
    expect(text).toContain("CGST 9%");
    expect(text).toContain("₹21,27,968");
    expect(text).toContain("Twenty-one lakh twenty-seven thousand nine hundred and sixty-eight rupees only");
    expect(text).toContain("₹12,76,780.80");
    expect(text).toContain("For Blacker Interiors");
    expect(text).toContain("Signature and date");
    expect(text).toMatch(/Page 1 of \d/);
    // Printed once: the same job again finds nothing waiting.
    expect(await print(id)).toEqual({ status: "skipped" });
  });

  it("prints Draft across a contract that has not gone out, and who signed once that is recorded", async () => {
    const draft = await waiting(contract({ final: false, retentionPercent: "5" }));
    await print(draft);
    const text = await textOf(
      (await store.get(`tenants/${tenantId}/contracts/${CONTRACT}/${draft}.pdf`))?.body ?? new Uint8Array(),
    );
    expect(text).toContain("Draft");
    expect(text).toContain("Retention: 5% of each invoice is held back until handover.");
    // The draft took the place of the document printed before it, file and all.
    expect(store.keys().filter((key) => key.includes(CONTRACT))).toEqual([
      `tenants/${tenantId}/contracts/${CONTRACT}/${draft}.pdf`,
    ]);

    const signed = await waiting(contract({ signed: { byName: "Sangeetha R", on: "2026-10-12" } }));
    await print(signed);
    const after = await textOf(
      (await store.get(`tenants/${tenantId}/contracts/${CONTRACT}/${signed}.pdf`))?.body ?? new Uint8Array(),
    );
    expect(after).toContain("Signed by Sangeetha R on 12 October 2026.");
    expect(after).not.toContain("Draft");
  });

  it("reads right to left in Arabic", async () => {
    const id = await waiting(contract({ locale: "ar", currency: "AED" }));
    expect(await print(id)).toMatchObject({ status: "printed" });
    const file = await store.get(`tenants/${tenantId}/contracts/${CONTRACT}/${id}.pdf`);
    const text = await textOf(file?.body ?? new Uint8Array());
    expect(text).toContain("C-2026-0001");
    expect(text).toMatch(/[؀-ۿ]/);
  });

  it("leaves a failure to the queue while retries remain, and records it on the last attempt", async () => {
    const broken: PdfPrinter = {
      print: () => Promise.reject(new Error("the browser is gone")),
      picture: () => Promise.reject(new Error("the browser is gone")),
      close: () => Promise.resolve(),
    };
    const id = await waiting(contract({ title: "Will not print" }));
    await expect(print(id, { pdf: broken, lastAttempt: false })).rejects.toThrow("the browser is gone");
    expect((await row(id))?.status).toBe("pending");
    expect(await print(id, { pdf: broken })).toEqual({ status: "failed" });
    expect(await row(id)).toMatchObject({ status: "failed", error: "the browser is gone", object_key: null });
  });

  it("waits for a row that is not committed yet, and is safe from other workspaces and bad jobs", async () => {
    const never = randomUUID();
    await expect(print(never, { lastAttempt: false })).rejects.toBeInstanceOf(NotCommittedYetError);
    expect(await print(never)).toEqual({ status: "skipped" });
    await expect(dispatch({ db }, "document-pdf", { tenantId })).rejects.toBeInstanceOf(InvalidJobError);
    const uae = (await pool.query("SELECT id FROM platform.tenants WHERE slug='test-interiors'")).rows[0]
      .id as string;
    const id = await waiting(contract({ title: "Mine" }));
    expect(
      await dispatch({ db, storage: store, pdf: printer }, "document-pdf", { tenantId: uae, documentId: id }),
    ).toEqual({ status: "skipped" });
    expect((await row(id))?.status).toBe("pending");
  });

  it("prints an invoice with its amounts, how to pay and a UPI QR code", async () => {
    const letterhead = contract().letterhead;
    const invoice: InvoiceDocumentInput = {
      locale: "en",
      letterhead,
      kind: "tax_invoice",
      number: "INV/26-27/0001",
      issueDate: "2026-10-10",
      dueDate: "2026-10-17",
      currency: "INR",
      seller: { taxNumber: "33AABCU9603R1ZM" },
      buyer: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai"], taxNumber: null },
      placeOfSupply: "TN",
      contractNumber: "C-2026-0001",
      label: "Main advance",
      serviceCode: "995473",
      amounts: {
        groups: [
          {
            rate: "18",
            taxableMinor: 108201750,
            components: [
              { name: "CGST", rate: "9", amountMinor: 9738158 },
              { name: "SGST", rate: "9", amountMinor: 9738157 },
            ],
          },
        ],
        taxableMinor: 108201750,
        roundingMinor: 15,
        totalMinor: 127678080,
      },
      amountInWords: "Twelve lakh seventy-six thousand seven hundred and eighty rupees and eighty paise only",
      upi: {
        uri: "upi://pay?pa=blacker%40okbank&pn=Blacker%20Interiors&am=1276780.80&cu=INR&tr=INV/26-27/0001",
        address: "blacker@okbank",
      },
      bank: {
        accountName: "Blacker Interiors",
        accountNumber: "0123 4567 8901",
        bankName: "State Bank of India",
        branch: null,
        code: "SBIN0001234",
      },
      notes: null,
    };
    const made = await pool.query(
      "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'invoice',$2,'en',$3::jsonb,$4) RETURNING id",
      [tenantId, INVOICE, JSON.stringify({ document: invoice, logo: null }), sha(Buffer.from(randomUUID()))],
    );
    const id = made.rows[0].id as string;
    expect(await print(id)).toMatchObject({ status: "printed", pages: 1 });
    const key = `tenants/${tenantId}/invoices/${INVOICE}/${id}.pdf`;
    expect(await row(id)).toMatchObject({ status: "ready", object_key: key });
    const file = await store.get(key);
    const text = await textOf(file?.body ?? new Uint8Array());
    expect(text).toContain("TAX INVOICE");
    expect(text).toContain("Invoice no.: INV/26-27/0001");
    expect(text).toContain("Our tax number: 33AABCU9603R1ZM");
    expect(text).toMatch(/Main advance 995473 18% ₹10,82,017\.50/);
    expect(text).toContain("₹12,76,780.80");
    expect(text).toContain("Scan to pay by UPI");
    expect(text).toContain("blacker@okbank");
    expect(text).toContain("SBIN0001234");
    // The QR code is a drawing inside the page: with it the file is clearly larger than without.
    const plain = await pool.query(
      "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'invoice',$2,'ta',$3::jsonb,$4) RETURNING id",
      [
        tenantId,
        INVOICE,
        JSON.stringify({ document: { ...invoice, upi: null }, logo: null }),
        sha(Buffer.from(randomUUID())),
      ],
    );
    await print(plain.rows[0].id as string);
    const without = await store.get(
      `tenants/${tenantId}/invoices/${INVOICE}/${plain.rows[0].id as string}.pdf`,
    );
    expect(file?.body.length ?? 0).toBeGreaterThan((without?.body.length ?? 0) + 1000);
  });

  it("prints a receipt, and a credit note under its own heading", async () => {
    const letterhead = contract().letterhead;
    const receipt: ReceiptDocumentInput = {
      locale: "en",
      letterhead,
      number: "RCT/26-27/0001",
      paidOn: "2026-10-12",
      currency: "INR",
      amountMinor: 50000000,
      amountInWords: "Five lakh rupees only",
      method: "upi",
      reference: "UTR123456",
      from: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence"] },
      seller: { taxNumber: "33AABCU9603R1ZM" },
      invoice: { number: "INV/26-27/0001", date: "2026-10-10" },
      notes: null,
    };
    const note: InvoiceDocumentInput = {
      locale: "en",
      letterhead,
      kind: "credit_note",
      number: "CN/26-27/0001",
      against: { number: "INV/26-27/0001", date: "2026-10-10", reason: "The loft was left out" },
      issueDate: "2026-10-14",
      dueDate: null,
      currency: "INR",
      seller: { taxNumber: "33AABCU9603R1ZM" },
      buyer: { name: "Mrs. Sangeetha", lines: [], taxNumber: null },
      placeOfSupply: "TN",
      contractNumber: "C-2026-0001",
      label: "Main advance",
      serviceCode: null,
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
        roundingMinor: 0,
        totalMinor: 11800,
      },
      amountInWords: "One hundred and eighteen rupees only",
      upi: null,
      bank: null,
      notes: null,
    };
    const printed = async (kind: string, document: unknown): Promise<string> => {
      const made = await pool.query(
        "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,$2,$3,'en',$4::jsonb,$5) RETURNING id",
        [tenantId, kind, INVOICE, JSON.stringify({ document, logo: null }), sha(Buffer.from(randomUUID()))],
      );
      const id = made.rows[0].id as string;
      expect(await print(id)).toMatchObject({ status: "printed", pages: 1 });
      const file = await store.get(`tenants/${tenantId}/${kind}s/${INVOICE}/${id}.pdf`);
      return textOf(file?.body ?? new Uint8Array());
    };
    const receiptText = await printed("receipt", receipt);
    expect(receiptText).toContain("RECEIPT");
    expect(receiptText).toContain("Receipt no.: RCT/26-27/0001");
    expect(receiptText).toContain("Received with thanks the sum of ₹5,00,000");
    expect(receiptText).toContain("UTR123456");
    expect(receiptText).toContain("INV/26-27/0001 (10 October 2026)");
    const noteText = await printed("credit_note", note);
    expect(noteText).toContain("CREDIT NOTE");
    expect(noteText).toContain("Credit note no.: CN/26-27/0001");
    expect(noteText).toContain("Against invoice: INV/26-27/0001 (10 October 2026)");
    expect(noteText).toContain("The loft was left out");
    expect(noteText).toContain("₹118");
  });

  it("prints a change order for the client to sign, and a contract with the change orders agreed since", async () => {
    const order: ChangeOrderDocumentInput = {
      locale: "en",
      letterhead: contract().letterhead,
      to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence"] },
      number: "CO-1",
      title: "A swing, and no loft",
      date: "2026-10-12",
      contract: { number: "C-2026-0001", date: "2026-10-10" },
      final: false,
      currency: "INR",
      lines: [
        { description: "A swing in the balcony", effect: "add", amountMinor: 1000000 },
        { description: "The loft is left out", effect: "remove", amountMinor: 500000 },
      ],
      change: {
        taxableMinor: 500000,
        components: [
          { name: "CGST", rate: "9", amountMinor: 45000 },
          { name: "SGST", rate: "9", amountMinor: 45000 },
        ],
        totalMinor: 590000,
      },
      valueBeforeMinor: 212796800,
      valueAfterMinor: 213386800,
      afterInWords: "Twenty one lakh thirty three thousand eight hundred sixty eight rupees only",
      signed: null,
    };
    const printed = async (kind: string, document: unknown, pages = 1): Promise<string> => {
      const made = await pool.query(
        "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,$2,$3,'en',$4::jsonb,$5) RETURNING id",
        [tenantId, kind, CONTRACT, JSON.stringify({ document, logo: null }), sha(Buffer.from(randomUUID()))],
      );
      const id = made.rows[0].id as string;
      expect(await print(id)).toMatchObject({ status: "printed", pages });
      const file = await store.get(`tenants/${tenantId}/${kind}s/${CONTRACT}/${id}.pdf`);
      return textOf(file?.body ?? new Uint8Array());
    };
    const draft = await printed("change_order", order);
    expect(draft).toContain("CHANGE ORDER");
    expect(draft).toContain("Change order no.: CO-1");
    expect(draft).toContain("Contract no.: C-2026-0001");
    expect(draft).toContain("A swing in the balcony");
    expect(draft).toContain("Taken off");
    expect(draft).toContain("+₹5,900");
    expect(draft).toContain("₹21,33,868");
    expect(draft).toContain("Draft");
    expect(draft).toContain("Signature and date");
    const agreed = await printed("change_order", {
      ...order,
      final: true,
      signed: { byName: "Sangeetha R", on: "2026-10-14" },
    });
    expect(agreed).toContain("Agreed by Sangeetha R on 14 October 2026.");
    expect(agreed).not.toContain("Draft");

    const withChanges = await printed(
      "contract",
      contract({
        changes: {
          orders: [{ number: "CO-1", title: "A swing, and no loft", on: "2026-10-14", totalMinor: 590000 }],
          valueNowMinor: 213386800,
        },
      }),
      // The list of change orders takes the contract onto a second page.
      2,
    );
    expect(withChanges).toContain("Change orders agreed since");
    expect(withChanges).toContain("A swing, and no loft");
    expect(withChanges).toContain("Contract value now");
    expect(withChanges).toContain("₹21,33,868");
  });

  it("prints a purchase order for the vendor, with Draft across one that is not placed", async () => {
    const order: PurchaseOrderDocumentInput = {
      locale: "en",
      letterhead: contract().letterhead,
      vendor: {
        name: "Sharon Ply Mart",
        lines: ["12, Timber Street, Chennai"],
        taxNumber: "33AAACS1234A1Z5",
      },
      number: "PO/26-27/0001",
      date: "2026-10-10",
      expectedOn: "2026-10-17",
      deliverTo: "Main store",
      projectName: "216/4, Golden opulence",
      buyerTaxNumber: "33AABCU9603R1ZM",
      currency: "INR",
      lines: [
        {
          description: "Plywood 18 mm",
          vendorCode: "SP-18",
          packLabel: "8 x 4 sheet",
          packSize: "32",
          unit: "sqft",
          packs: "12",
          priceMinor: 240000,
          amountMinor: 2880000,
        },
      ],
      amounts: {
        taxableMinor: 2880000,
        components: [
          { name: "CGST", rate: "9", amountMinor: 259200 },
          { name: "SGST", rate: "9", amountMinor: 259200 },
        ],
        totalMinor: 3398400,
      },
      amountInWords: "Thirty-three thousand nine hundred and eighty-four rupees only",
      notes: "Deliver before noon.",
    };
    const printed = async (document: PurchaseOrderDocumentInput): Promise<string> => {
      const made = await pool.query(
        "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'purchase_order',$2,'en',$3::jsonb,$4) RETURNING id",
        [tenantId, CONTRACT, JSON.stringify({ document, logo: null }), sha(Buffer.from(randomUUID()))],
      );
      const id = made.rows[0].id as string;
      expect(await print(id)).toMatchObject({ status: "printed", pages: 1 });
      const file = await store.get(`tenants/${tenantId}/purchase_orders/${CONTRACT}/${id}.pdf`);
      return textOf(file?.body ?? new Uint8Array());
    };
    const placed = await printed(order);
    expect(placed).toContain("PURCHASE ORDER");
    expect(placed).toContain("Order no.: PO/26-27/0001");
    expect(placed).toContain("Sharon Ply Mart");
    expect(placed).toContain("Plywood 18 mm");
    expect(placed).toContain("8 x 4 sheet");
    expect(placed).toContain("₹33,984");
    expect(placed).toContain("Deliver to: Main store");
    expect(placed).not.toContain("Draft");
    const draft = await printed({ ...order, number: null });
    expect(draft).toContain("Draft");
    expect(draft).not.toContain("Order no.");
  });

  it("prints a handover pack with what was built, the contract's value and what is left to close", async () => {
    const pack: HandoverDocumentInput = {
      locale: "en",
      letterhead: contract().letterhead,
      project: "216/4, Golden opulence",
      client: "Mrs. Sangeetha",
      handedOverOn: "2026-11-20",
      work: [{ title: "Bedroom 1", lines: ["Wardrobe, 3 doors", "Loft"] }],
      contract: {
        number: "C-2026-0001",
        currency: "INR",
        signedMinor: 11800000,
        changes: [{ number: "CO-1", title: "A swing in the balcony", totalMinor: 590000 }],
        valueMinor: 12390000,
      },
      snags: { raised: 2, closed: 1, open: [{ number: 2, title: "Skirting gap", fixed: false }] },
      inspections: [{ title: "Before handover", date: "2026-11-18", pass: 10, fail: 0, na: 0, done: true }],
      warrantyNotes: "Hardware: 5 years from the maker.",
      notes: null,
    };
    const made = await pool.query(
      "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'handover_pack',$2,'en',$3::jsonb,$4) RETURNING id",
      [tenantId, CONTRACT, JSON.stringify({ document: pack, logo: null }), sha(Buffer.from(randomUUID()))],
    );
    const id = made.rows[0].id as string;
    expect(await print(id)).toMatchObject({ status: "printed", pages: 1 });
    const file = await store.get(`tenants/${tenantId}/handover_packs/${CONTRACT}/${id}.pdf`);
    const text = await textOf(file?.body ?? new Uint8Array());
    expect(text).toContain("HANDOVER");
    expect(text).toContain("216/4, Golden opulence");
    expect(text).toContain("Wardrobe, 3 doors");
    expect(text).toContain("₹1,18,000");
    expect(text).toContain("+₹5,900");
    expect(text).toContain("₹1,23,900");
    expect(text).toContain("Skirting gap");
    expect(text).toContain("Hardware: 5 years from the maker.");
  });
  it("prints a design deck as landscape sheets: cover, plan, a sheet a picture, then the pages in words", async () => {
    const deck = (approved: boolean, over: Partial<DeckDocumentInput> = {}): DeckDocumentInput => ({
      locale: "en",
      letterhead: contract().letterhead,
      project: "213/4, Golden opulence",
      client: "Mrs. Sangeetha",
      design: {
        name: "Warm and plain",
        version: 1,
        style: "indian_contemporary",
        budgetTier: "premium",
        palette: ["#fbf3e4", "#1f5c4d"],
        brief: "Warm wood, brass handles.",
        approved,
      },
      areaUnit: "sqft",
      appendix: true,
      planPicture: null,
      pictures: [],
      plan: {
        name: "Flat",
        drawn: true,
        totalArea: "120.00",
        box: { x: -200, y: -200, width: 3700, height: 4300 },
        rooms: [
          {
            name: "Bed room",
            area: "120.00",
            points: [
              [150, 150],
              [3198, 150],
              [3198, 3807.6],
              [150, 3807.6],
            ],
            middle: [1674, 1978.8],
            width: 3048,
          },
        ],
        walls: [{ x1: 0, y1: 75, x2: 3348, y2: 75, thickness: 150 }],
        gaps: [{ x1: 1000, y1: 75, x2: 1900, y2: 75, thickness: 150 }],
      },
      rooms: [
        {
          name: "Bed room",
          type: "bedroom",
          area: "120.00",
          choices: [{ aspect: "finishes", text: "Walnut veneer" }],
          notes: null,
          items: [{ description: "Sliding wardrobe", size: `7'0" x 6'10.7"`, quantity: "1" }],
        },
      ],
      ...over,
    });
    const printed = async (
      document: DeckDocumentInput,
      files: Record<string, unknown> = {},
    ): Promise<{ text: string; pdf: Uint8Array; pages: number }> => {
      const made = await pool.query(
        "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'design_deck',$2,'en',$3::jsonb,$4) RETURNING id",
        [
          tenantId,
          CONTRACT,
          JSON.stringify({ document, logo: null, ...files }),
          sha(Buffer.from(randomUUID())),
        ],
      );
      const id = made.rows[0].id as string;
      const result = (await print(id)) as { status: string; pages?: number };
      expect(result).toMatchObject({ status: "printed" });
      const file = await store.get(`tenants/${tenantId}/design_decks/${CONTRACT}/${id}.pdf`);
      const pdf = file?.body ?? new Uint8Array();
      return { text: await textOf(pdf), pdf, pages: result.pages ?? 0 };
    };
    const sheetsOf = (pdf: Uint8Array): string[] =>
      Buffer.from(pdf)
        .toString("latin1")
        .match(/\/MediaBox\s*\[[^\]]*\]/g) ?? [];
    const plain = await printed(deck(true));
    const approved = plain.text;
    // The cover, the plan as drawn, and one page in words: every one a landscape sheet, four to three.
    expect(plain.pages).toBe(3);
    expect(sheetsOf(plain.pdf)).toHaveLength(3);
    for (const box of sheetsOf(plain.pdf)) expect(box).toMatch(/\[\s*0 0 720 540\s*\]/);
    expect(approved).toMatch(/PROPOSED INTERIORS FOR MRS\. SANGEETHA/i);
    expect(approved).toMatch(/FLOOR PLAN: FLAT/i);
    expect(approved).toContain("DESIGN PROPOSAL");
    expect(approved).toContain("Prepared for Mrs. Sangeetha");
    expect(approved).toContain("Indian contemporary");
    expect(approved).toContain("All rooms together: 120.00 sq.ft.");
    expect(approved).toContain("Walnut veneer");
    expect(approved).toContain("1 x Sliding wardrobe");
    expect(approved).not.toContain("Not yet approved");
    expect(approved).not.toMatch(/Page \d/);
    expect((await printed(deck(false))).text).toContain("Not yet approved");

    // With pictures: the drawing as it was received, a large render, and one that is gone from the store.
    const received = pngOf(1200, 900, [250, 250, 250]);
    const render = pngOf(3200, 2400, [190, 160, 120]);
    await store.put(`tenants/${tenantId}/floor_plan_source/p/received.png`, received, "image/png");
    await store.put(`tenants/${tenantId}/design_picture/d/living.png`, render, "image/png");
    const ref = (key: string, body: Buffer) => ({ key, sha256: sha(body), contentType: "image/png" });
    const pictured = await printed(
      deck(true, {
        appendix: false,
        planPicture: { src: null },
        pictures: [
          { title: "Living – TV unit", src: null },
          { title: "Kitchen", src: null },
        ],
      }),
      {
        planPicture: ref(`tenants/${tenantId}/floor_plan_source/p/received.png`, received),
        pictures: [
          ref(`tenants/${tenantId}/design_picture/d/living.png`, render),
          ref(`tenants/${tenantId}/design_picture/d/gone.png`, render),
        ],
      },
    );
    // Cover, the drawing as received, the plan as drawn, one picture. The picture that is gone has no sheet.
    expect(pictured.pages).toBe(4);
    for (const box of sheetsOf(pictured.pdf)) expect(box).toMatch(/\[\s*0 0 720 540\s*\]/);
    expect(pictured.text).toMatch(/FLOOR PLAN AS DRAWN: FLAT/i);
    expect(pictured.text).toMatch(/LIVING – TV UNIT/i);
    expect(pictured.text).not.toMatch(/KITCHEN/i);
    expect(pictured.text).not.toContain("DESIGN PROPOSAL");
    expect(pictured.text).toContain("Views are indicative.");
    // The render went in no larger than a sheet needs: 3200 pixels across became 2400.
    const raw = Buffer.from(pictured.pdf).toString("latin1");
    expect(raw).toMatch(/\/Width 2400\b/);
    expect(raw).not.toMatch(/\/Width 3200\b/);
    expect(raw).toMatch(/\/Width 1200\b/);
  }, 120_000);

  it("prints an indicative deck: a cover and the pages with the rooms and the range, Indicative across each", async () => {
    const document: IndicativeDeckInput = {
      locale: "en",
      letterhead: {
        name: "Blacker Interiors",
        logo: null,
        bandColour: "#1f3a4d",
        footerColour: null,
        address: "12 Example Road, Chennai",
        phone: "+91 98765 00000",
        email: null,
        website: null,
        signatoryName: null,
        signatoryTitle: null,
      },
      name: "Lakshmi Narayanan",
      madeOn: "2026-10-11",
      style: "indian_contemporary",
      palette: ["#fbf3e4", "#e8c9a0", "#b8693d"],
      budgetTier: "standard",
      areaUnit: "sqft",
      currency: "INR",
      roomsFrom: "ai",
      rooms: [
        {
          name: "Bed room",
          type: "bedroom",
          size: `10'0" x 12'0"`,
          area: "120.00",
          range: { from: 16_200_000, to: 20_700_000 },
        },
        {
          name: "Kitchen",
          type: "kitchen",
          size: `9'0" x 10'0"`,
          area: "90.00",
          range: { from: 19_400_000, to: 24_900_000 },
        },
        { name: "Toilet", type: "toilet", size: `5'0" x 8'0"`, area: "40.00", range: null },
      ],
      totalArea: "250.00",
      total: { from: 35_600_000, to: 45_600_000 },
    };
    const entity = randomUUID();
    const made = await pool.query(
      "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'indicative_deck',$2,'en',$3::jsonb,$4) RETURNING id",
      [tenantId, entity, JSON.stringify({ document, logo: null }), sha(Buffer.from(randomUUID()))],
    );
    const id = made.rows[0].id as string;
    const result = (await print(id)) as { status: string; pages?: number };
    expect(result).toMatchObject({ status: "printed" });
    const row = await pool.query("SELECT status, object_key, pages FROM app.documents WHERE id = $1", [id]);
    expect(row.rows[0]).toMatchObject({ status: "ready" });
    const file = await store.get(row.rows[0].object_key as string);
    const pdf = file?.body ?? new Uint8Array();
    const sheets =
      Buffer.from(pdf)
        .toString("latin1")
        .match(/\/MediaBox\s*\[[^\]]*\]/g) ?? [];
    // A cover and at least one page in words, every one a landscape sheet, four to three, without page numbers.
    expect(sheets.length).toBeGreaterThanOrEqual(2);
    for (const box of sheets) expect(box).toMatch(/\[\s*0 0 720 540\s*\]/);
    const text = await textOf(pdf);
    expect(text).toMatch(/INDICATIVE PROPOSAL/i);
    expect(text).toContain("Prepared for Lakshmi Narayanan");
    expect(text).toContain("Indicative, subject to site measurement");
    expect(text).toContain("11 October 2026");
    for (const said of ["Bed room", "120.00", "250.00", "Indian contemporary", "Budget: Standard"])
      expect(text).toContain(said);
    // Ranges only, the rupee sign and Indian grouping; what has no rate is named, not priced.
    expect(text).toContain("₹1,62,000 to ₹2,07,000");
    expect(text).toContain("₹3,56,000 to ₹4,56,000");
    expect(text).toContain("After a site visit");
    expect(text).toContain("This is a range, not a quote.");
    expect(text).not.toMatch(/Page \d/);
  }, 60_000);
});
