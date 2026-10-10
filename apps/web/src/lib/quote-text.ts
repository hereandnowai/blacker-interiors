import type { QuoteVersionView, QuoteWarningView } from "@/lib/quotes";

/** A translator for the `quotes` messages, as both server and browser components have one. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

/** What a warning says, in words. */
export function warningText(t: Translate, w: QuoteWarningView): string {
  switch (w.code) {
    case "area_mismatch":
      return t("warnings.area_mismatch", { stated: w.stated ?? "", measured: w.measured ?? "" });
    case "zero_amount":
      return t("warnings.zero_amount");
    case "incomplete_line": {
      const part = typeof w.missing === "string" ? w.missing : "measurements";
      return t(`warnings.incomplete.${part}`);
    }
    case "serial_gap":
      return t("warnings.serial_gap", { missing: (Array.isArray(w.missing) ? w.missing : []).join(", ") });
    case "serial_order":
      return t("warnings.serial_order", { serial: w.serial ?? 0, before: w.before ?? 0 });
    case "serial_duplicate":
      return t("warnings.serial_duplicate", { serial: w.serial ?? 0 });
    case "term_conflict":
      return t("warnings.term_conflict", { term: w.term ?? "" });
    case "reference_mismatch":
      return t("warnings.reference_mismatch", { quote: w.quote ?? "", plan: w.plan ?? "" });
    case "low_margin":
      return t(w.at ? "warnings.low_margin" : "warnings.low_margin_quote", {
        margin: w.marginPercent ?? "",
        limit: w.limitPercent ?? "",
      });
    default:
      return w.code;
  }
}

/** Where a warning is, in words ("Living, line 1"), or null when it is about the whole quote. */
export function warningPlace(
  t: Translate,
  w: QuoteWarningView,
  sections: Pick<QuoteVersionView["sections"][number], "title">[],
): string | null {
  if (!w.at) return null;
  return t("warnings.where", { section: sections[w.at.section]?.title ?? "", line: w.at.line + 1 });
}

/** The measurements of a line as they are written on a quote: "26 x 2.75 x 2". */
export const measurementsText = (line: {
  width: string | null;
  height: string | null;
  depth: string | null;
}): string => [line.width, line.height, line.depth].filter((v): v is string => v !== null).join(" × ");
