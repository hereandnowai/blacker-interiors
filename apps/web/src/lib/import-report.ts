/** The error report of a CSV import. Pure, so that it can be tested on its own. */
export interface ReportRow {
  line: number;
  errors: string[];
  raw?: Record<string, string>;
}

/**
 * One CSV cell. Quotes are doubled, and a value that a spreadsheet would run as a formula (it starts with =, +, - or
 * @) gets a leading apostrophe: the report is made from what strangers typed into a file.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The rows with problems as a CSV file: row number, what is wrong, then the row as it was in the upload. */
export function errorReportCsv(
  rows: ReportRow[],
  problem: (code: string) => string,
  headers: [string, string],
): string {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r.raw ?? {})))];
  const lines = [
    [...headers, ...columns].map(csvCell).join(","),
    ...rows.map((r) =>
      [String(r.line), r.errors.map(problem).join("; "), ...columns.map((c) => r.raw?.[c] ?? "")]
        .map(csvCell)
        .join(","),
    ),
  ];
  // The byte-order mark makes spreadsheet programs read Tamil and Arabic text as UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
