import { createHash } from "node:crypto";
import type { LetterheadLogo, LetterheadSettings } from "@designos/config";
import type { Locale } from "@designos/i18n";
import type { QuoteDocumentInput } from "@designos/pdf-templates";
import type { QuoteVersionView } from "./quote-model.js";

/**
 * What goes into a quote's PDF (PRD M8, ADR-0003, Phase 2 S8). Pure: it arranges figures the engine has already
 * worked out, the workspace's letterhead and who the quote is for into the one document the worker prints. The
 * result is kept with the document, so a retry prints exactly the same thing, and its hash says whether a PDF asked
 * for again is still the same PDF.
 */
export interface StoredDocumentInput {
  document: QuoteDocumentInput;
  /** Where the logo is kept; the worker puts the picture into the page. Its checksum is part of the hash. */
  logo: Pick<LetterheadLogo, "key" | "sha256" | "contentType"> | null;
}

/** The statuses of a version that has gone out: its PDF is the document itself, not a draft of it. */
const FINAL = new Set(["issued", "accepted", "declined", "expired", "superseded"]);

export function documentInput(o: {
  locale: Locale;
  workspaceName: string;
  letterhead: LetterheadSettings;
  logo: LetterheadLogo | null;
  client: { name: string };
  property: {
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    city: string | null;
    postalCode: string | null;
  } | null;
  number: string;
  title: string | null;
  amountInWords: string;
  version: QuoteVersionView;
}): StoredDocumentInput {
  const v = o.version;
  const place = [o.property?.locality, o.property?.city].filter((part): part is string => !!part).join(", ");
  const lines = [
    o.property?.addressLine1,
    o.property?.addressLine2,
    [place, o.property?.postalCode].filter((part): part is string => !!part).join(" "),
  ].filter((line): line is string => !!line);
  return {
    logo: o.logo ? { key: o.logo.key, sha256: o.logo.sha256, contentType: o.logo.contentType } : null,
    document: {
      locale: o.locale,
      letterhead: { name: o.workspaceName, logo: null, ...o.letterhead },
      to: { name: o.client.name, lines },
      number: o.number,
      title: o.title,
      versionNo: v.versionNo,
      final: FINAL.has(v.status),
      currency: v.currency,
      issueDate: v.issueDate,
      validUntil: v.validUntil,
      reference: v.reference,
      notes: v.notes,
      sections: v.sections.map((section) => ({
        serial: section.serial,
        title: section.title,
        discountMinor: section.discountMinor,
        subtotalMinor: section.subtotalMinor,
        lines: section.lines.map((line) => ({
          serial: line.serial,
          description: line.description,
          kind: line.kind,
          width: line.width,
          height: line.height,
          depth: line.depth,
          quantity: line.quantity,
          unit: line.unit,
          rate: line.rate,
          amountMinor: line.amountMinor,
        })),
      })),
      totals: {
        grossMinor: v.totals.grossMinor,
        discountMinor: v.totals.discountMinor,
        totalMinor: v.totals.totalMinor,
        roundedMinor: v.totals.roundedMinor,
        payableMinor: v.totals.payableMinor,
        payableRoundedMinor: v.totals.payableRoundedMinor,
        payableRoundingDifferenceMinor: v.totals.payableRoundingDifferenceMinor,
      },
      tax: v.tax
        ? {
            pricesIncludeTax: v.tax.pricesIncludeTax,
            groups: v.tax.groups.map((group) => ({
              components: group.components.map((c) => ({
                name: c.name,
                rate: c.rate,
                amountMinor: c.amountMinor,
              })),
            })),
          }
        : null,
      amountInWords: o.amountInWords,
      schedule: v.schedule.map((m) => ({ label: m.label, percent: m.percent, amountMinor: m.amountMinor })),
      materials: v.materials,
      terms: v.terms,
    },
  };
}

/** JSON with the keys of every object in order, so that the same input always writes the same text. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The SHA-256 of what would be printed, whatever document it is: the same hash means the same PDF. */
export const hashStable = (input: unknown): string =>
  createHash("sha256").update(stable(input)).digest("hex");

/** The same for a quote's document. */
export const hashInput = (input: StoredDocumentInput): string => hashStable(input);

/** "Q-2026-0007-v2-en.pdf": the name a downloaded file gets. Only plain characters, whatever the number holds. */
export const pdfFileName = (number: string, versionNo: number, locale: string): string =>
  `${number.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "quote"}-v${String(versionNo)}-${locale}.pdf`;
