import { LEAD_PROPERTY_TYPES, LEAD_SOURCES, type LeadPropertyType, type LeadSource } from "@designos/config";
import { parseMoneyToMinor } from "@designos/i18n";
import Papa from "papaparse";
import { toE164 } from "../common/phone.js";

/**
 * Reads a CSV file of leads (PRD M1 "CSV import"). Pure: text in, checked rows out. The first line names the columns;
 * names are matched without regard to case, spaces or punctuation, and a few everyday alternatives are understood
 * ("Mobile" for the phone). Every data row comes back either as a lead ready to be created or with what is wrong with
 * it, so the user can see the whole file before anything is saved.
 */
export const IMPORT_LIMITS = { bytes: 1_000_000, rows: 5_000 } as const;

export type ImportColumn =
  | "name"
  | "phone"
  | "email"
  | "source"
  | "propertyType"
  | "configuration"
  | "locality"
  | "city"
  | "budgetMin"
  | "budgetMax"
  | "notes";

const HEADERS: Record<ImportColumn, string[]> = {
  name: ["name", "fullname", "customer", "customername", "leadname", "client", "clientname"],
  phone: ["phone", "mobile", "phonenumber", "mobilenumber", "contactnumber", "contact", "whatsapp"],
  email: ["email", "emailaddress", "mail"],
  source: ["source", "leadsource"],
  propertyType: ["propertytype", "property", "type"],
  configuration: ["configuration", "config", "bhk"],
  locality: ["locality", "area"],
  city: ["city", "town"],
  budgetMin: ["budgetmin", "budgetfrom", "minimumbudget", "minbudget"],
  budgetMax: ["budgetmax", "budgetupto", "maximumbudget", "maxbudget", "budget"],
  notes: ["notes", "note", "remarks", "comments", "comment", "message", "requirement", "requirements"],
};

export type ImportRowError =
  | "name_required"
  | "phone_invalid"
  | "email_invalid"
  | "source_unknown"
  | "property_type_unknown"
  | "budget_invalid"
  | "budget_order"
  | "too_long";

export interface ImportLead {
  name: string;
  phone: string | null;
  email: string | null;
  source: LeadSource;
  propertyType: LeadPropertyType | null;
  configuration: string | null;
  locality: string | null;
  city: string | null;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  notes: string | null;
}

export interface ImportRow {
  /** Line in the file, counting the header as line 1. */
  line: number;
  /** Present when the row can be imported. */
  lead: ImportLead | null;
  errors: ImportRowError[];
  /** The row as it was in the file, kept for rows with errors so the report can show what to fix. */
  raw?: Record<string, string>;
}

export type ParseFailure = "empty" | "too_large" | "too_many_rows" | "no_name_column" | "unreadable";

export type ParseResult =
  | { ok: true; rows: ImportRow[]; ignoredColumns: string[]; columns: ImportColumn[] }
  | { ok: false; reason: ParseFailure };

const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const MAX: Partial<Record<ImportColumn, number>> = {
  name: 200,
  configuration: 60,
  locality: 120,
  city: 120,
  notes: 5000,
};

/** "Walk-in", "walk in" and "WALK_IN" all name the same source. */
function pick<T extends string>(value: string, options: readonly T[]): T | null {
  const wanted = squash(value);
  return options.find((option) => squash(option) === wanted) ?? null;
}

export function parseLeadCsv(text: string, tenant: { region: string; currency: string }): ParseResult {
  if (Buffer.byteLength(text, "utf8") > IMPORT_LIMITS.bytes) return { ok: false, reason: "too_large" };
  // A spreadsheet saved under a .csv name is not text: it is full of zero bytes.
  if (text.includes(String.fromCharCode(0))) return { ok: false, reason: "unreadable" };
  const withoutMark = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // the byte-order mark Excel adds
  const records = Papa.parse<string[]>(withoutMark, { skipEmptyLines: false }).data;
  const header = records[0];
  // Blank rows are skipped but still counted, so that a row's number here is its number in the spreadsheet.
  const data = records
    .map((cells, index) => ({ cells, line: index + 1 }))
    .slice(1)
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (!header || data.length === 0) return { ok: false, reason: "empty" };
  if (data.length > IMPORT_LIMITS.rows) return { ok: false, reason: "too_many_rows" };

  const columns = new Map<number, ImportColumn>();
  const ignoredColumns: string[] = [];
  header.forEach((title, index) => {
    const key = squash(title);
    const column = (Object.keys(HEADERS) as ImportColumn[]).find((c) => HEADERS[c].includes(key));
    if (column && ![...columns.values()].includes(column)) columns.set(index, column);
    else if (title.trim() !== "") ignoredColumns.push(title.trim().slice(0, 60));
  });
  if (![...columns.values()].includes("name")) return { ok: false, reason: "no_name_column" };

  const rows = data.map(({ cells, line }): ImportRow => {
    const value = (column: ImportColumn): string => {
      const at = [...columns.entries()].find(([, c]) => c === column)?.[0];
      return at === undefined ? "" : (cells[at] ?? "").trim();
    };
    const errors = new Set<ImportRowError>();
    const textOf = (column: ImportColumn): string | null => {
      const v = value(column);
      if (v.length > (MAX[column] ?? 200)) errors.add("too_long");
      return v === "" ? null : v;
    };

    const name = textOf("name");
    if (!name) errors.add("name_required");
    const rawPhone = value("phone");
    const phone = rawPhone === "" ? null : toE164(rawPhone, tenant.region);
    if (rawPhone !== "" && !phone) errors.add("phone_invalid");
    const rawEmail = value("email").toLowerCase();
    const emailOk = rawEmail.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail);
    if (rawEmail !== "" && !emailOk) errors.add("email_invalid");
    const rawSource = value("source");
    const source = rawSource === "" ? "csv_import" : pick(rawSource, LEAD_SOURCES);
    if (!source) errors.add("source_unknown");
    const rawType = value("propertyType");
    const propertyType = rawType === "" ? null : pick(rawType, LEAD_PROPERTY_TYPES);
    if (rawType !== "" && !propertyType) errors.add("property_type_unknown");
    const amount = (column: "budgetMin" | "budgetMax"): number | null => {
      const v = value(column);
      if (v === "") return null;
      const minor = parseMoneyToMinor(v, tenant.currency);
      if (minor === null) errors.add("budget_invalid");
      return minor;
    };
    const budgetMinMinor = amount("budgetMin");
    const budgetMaxMinor = amount("budgetMax");
    if (budgetMinMinor !== null && budgetMaxMinor !== null && budgetMinMinor > budgetMaxMinor) {
      errors.add("budget_order");
    }
    const lead: ImportLead = {
      name: name ?? "",
      phone,
      email: rawEmail === "" ? null : rawEmail,
      source: source ?? "csv_import",
      propertyType,
      configuration: textOf("configuration"),
      locality: textOf("locality"),
      city: textOf("city"),
      budgetMinMinor,
      budgetMaxMinor,
      notes: textOf("notes"),
    };
    if (errors.size === 0) return { line, lead, errors: [] };
    const raw: Record<string, string> = {};
    header.forEach((title, i) => {
      if (title.trim() !== "") raw[title.trim().slice(0, 60)] = (cells[i] ?? "").slice(0, 300);
    });
    return { line, lead: null, errors: [...errors], raw };
  });
  return { ok: true, rows, ignoredColumns, columns: [...columns.values()] };
}

/** A starter file with the column names the import understands and one example row. */
export const LEAD_CSV_TEMPLATE =
  "Name,Phone,Email,Source,Property type,Configuration,Locality,City,Budget from,Budget up to,Notes\r\n" +
  'Meena Subramanian,98842 25678,meena@example.com,Referral,Apartment,3BHK,Anna Nagar,Chennai,1500000,2500000,"Kitchen and wardrobes first"\r\n';
