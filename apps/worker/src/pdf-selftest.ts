import { pageFooterHtml, renderQuoteHtml } from "@designos/pdf-templates";
import { countPdfPages, createChromiumPrinter } from "./pdf-printer.js";

/**
 * Proves that this installation can make a PDF: lays out a one-line quote in English and in Arabic and prints both
 * with the browser that is installed here. It needs no database, no queue and no network, so it can be run in a
 * freshly built worker image (`node --import tsx src/pdf-selftest.ts`), under the same restrictions the worker runs
 * with in production. Exits with 1 and the reason when anything is missing (the browser, a system library, a font).
 */
const sample = (locale: "en" | "ar") =>
  renderQuoteHtml({
    locale,
    letterhead: {
      name: "Self test",
      logo: null,
      bandColour: null,
      footerColour: null,
      address: "1 Test Street",
      phone: null,
      email: null,
      website: null,
      signatoryName: "The worker",
      signatoryTitle: null,
    },
    to: { name: "Nobody", lines: [] },
    number: "Q-0000-0000",
    title: "Self test",
    versionNo: 1,
    final: false,
    currency: "INR",
    issueDate: "2026-01-01",
    validUntil: null,
    reference: null,
    notes: null,
    sections: [
      {
        serial: 1,
        title: "Room",
        discountMinor: 0,
        subtotalMinor: 100000,
        lines: [
          {
            serial: null,
            description: "Line",
            kind: "lump_sum",
            width: null,
            height: null,
            depth: null,
            quantity: null,
            unit: null,
            rate: null,
            amountMinor: 100000,
          },
        ],
      },
    ],
    totals: {
      grossMinor: 100000,
      discountMinor: 0,
      totalMinor: 100000,
      roundedMinor: 100000,
      payableMinor: 100000,
      payableRoundedMinor: 100000,
      payableRoundingDifferenceMinor: 0,
    },
    tax: null,
    amountInWords: "One thousand rupees only",
    schedule: [],
    materials: [],
    terms: [],
  });

const printer = createChromiumPrinter({ timeoutMs: 60_000 });
try {
  for (const locale of ["en", "ar"] as const) {
    const pdf = await printer.print(sample(locale), { footerHtml: pageFooterHtml(locale) });
    const pages = countPdfPages(pdf);
    if (Buffer.from(pdf.slice(0, 5)).toString("latin1") !== "%PDF-" || pages < 1) {
      throw new Error(`The ${locale} sample did not come out as a PDF`);
    }
    console.log(`pdf selftest ok: ${locale}, ${String(pdf.length)} bytes, ${String(pages)} page(s)`);
  }
} catch (err) {
  console.error(`pdf selftest FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await printer.close();
}
