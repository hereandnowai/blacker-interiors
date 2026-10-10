import type { LetterheadLogo, LetterheadSettings } from "@designos/config";
import type { ContractRow } from "@designos/db";
import type { Locale } from "@designos/i18n";
import type { ContractDocumentInput } from "@designos/pdf-templates";

/**
 * What goes into a contract's PDF (PRD M9, ADR-0003, Phase 4 S3). Pure: it arranges what the contract keeps (the
 * value the engine worked out, the schedule), its wording with the merge fields filled in, the workspace's
 * letterhead and who the contract is with into the one document the worker prints. The result is kept with the
 * document, so a retry prints exactly the same thing, and its hash says whether a PDF asked for again is still the
 * same PDF.
 */
export interface StoredContractInput {
  document: ContractDocumentInput;
  /** Where the logo is kept; the worker puts the picture into the page. Its checksum is part of the hash. */
  logo: Pick<LetterheadLogo, "key" | "sha256" | "contentType"> | null;
}

export function contractDocumentInput(o: {
  locale: Locale;
  workspaceName: string;
  /** The workspace's time zone: the days on the document are days of its calendar. */
  timezone: string;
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
  contract: ContractRow;
  /** The wording with its merge fields filled in. */
  sections: { heading: string; clauses: string[] }[];
  amountInWords: string;
  /**
   * The change orders agreed since signing, with what the contract is worth now. `contract` then carries the value
   * that was signed, which is what the document is about. Left out when there are none.
   */
  changes?: {
    orders: { number: string; title: string; signedAt: Date; totalMinor: number }[];
    valueNowMinor: number;
  };
}): StoredContractInput {
  const c = o.contract;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: o.timezone });
  const place = [o.property?.locality, o.property?.city].filter((part): part is string => !!part).join(", ");
  const lines = [
    o.property?.addressLine1,
    o.property?.addressLine2,
    [place, o.property?.postalCode].filter((part): part is string => !!part).join(" "),
  ].filter((line): line is string => !!line);
  // "5.00" is written "5", "2.50" stays "2.5": the percentage as a person would say it.
  const retention = c.retentionPercent.replace(/\.?0+$/, "");
  return {
    logo: o.logo ? { key: o.logo.key, sha256: o.logo.sha256, contentType: o.logo.contentType } : null,
    document: {
      locale: o.locale,
      letterhead: { name: o.workspaceName, logo: null, ...o.letterhead },
      to: { name: o.client.name, lines },
      number: c.number,
      title: c.title,
      date: day.format(c.createdAt),
      quoteNumber: c.quoteNumber,
      final: c.status === "sent" || c.status === "signed",
      currency: c.currency,
      sections: o.sections,
      value: {
        taxableMinor: c.value.taxableMinor,
        components: c.value.groups.flatMap((group) => group.components),
        roundingMinor: c.value.roundingMinor,
        totalMinor: c.value.totalMinor,
      },
      amountInWords: o.amountInWords,
      schedule: c.schedule,
      retentionPercent: Number(c.retentionPercent) > 0 ? retention : null,
      signed:
        c.status === "signed" && c.signedAt && c.signedByName
          ? { byName: c.signedByName, on: day.format(c.signedAt) }
          : null,
      // Only when there are any: a contract without change orders prints exactly as it did before.
      ...(o.changes && o.changes.orders.length > 0
        ? {
            changes: {
              orders: o.changes.orders.map((order) => ({
                number: order.number,
                title: order.title,
                on: day.format(order.signedAt),
                totalMinor: order.totalMinor,
              })),
              valueNowMinor: o.changes.valueNowMinor,
            },
          }
        : {}),
    },
  };
}

/** "C-2026-0001-en.pdf": the name a downloaded file gets. Only plain characters, whatever the number holds. */
export const contractPdfFileName = (number: string, locale: string): string =>
  `${number.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "contract"}-${locale}.pdf`;
