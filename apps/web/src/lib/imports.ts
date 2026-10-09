import "server-only";

export type ImportStatus = "preview" | "queued" | "running" | "done" | "failed";

export interface ImportSummary {
  id: string;
  filename: string;
  status: ImportStatus;
  totalRows: number;
  validRows: number;
  processedRows: number;
  createdCount: number;
  ignoredColumns: string[];
  failure: string | null;
  by: { name: string | null; email: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ImportRow {
  /** Row number as in the spreadsheet (the header is row 1). */
  line: number;
  lead: {
    name: string;
    phone: string | null;
    email: string | null;
    source: string;
    city: string | null;
    locality: string | null;
    budgetMinMinor: number | null;
    budgetMaxMinor: number | null;
  } | null;
  errors: string[];
  raw?: Record<string, string>;
}

export interface ImportDetail extends ImportSummary {
  preview: ImportRow[];
  errorRows: ImportRow[];
}
