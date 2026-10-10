import { assertUuid, Prisma } from "./client.js";

/**
 * Paging through a list that is ordered by creation time, newest first. PostgreSQL keeps times to the microsecond
 * and a JavaScript date only to the millisecond, so a page boundary held as a date falls between rows: everything
 * saved in the same instant as the last row of a page (one import, one sweep, one transaction) would be skipped on
 * the next page. The boundary therefore travels as the exact text the database gave out.
 */
export interface PageAfter {
  /** `createdAtExact` of the last row of the previous page. */
  at: string;
  id: string;
}

const EXACT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** True for a UTC time as `exactTime` writes it (a plain ISO time with milliseconds is accepted too). */
export const isExactTime = (value: string): boolean => EXACT.test(value) && !Number.isNaN(Date.parse(value));

/** Select this next to the row: its creation time to the microsecond, in UTC. */
export const exactTime = (column: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The boundary as SQL values, checked first: `(created_at, id) < (${at}, ${id})` continues after it. */
export function pageAfter(cursor: PageAfter): { at: Prisma.Sql; id: Prisma.Sql } {
  assertUuid(cursor.id, "cursor id");
  if (!isExactTime(cursor.at)) throw new Error("Invalid page boundary");
  return { at: Prisma.sql`${cursor.at}::timestamptz`, id: Prisma.sql`${cursor.id}::uuid` };
}
