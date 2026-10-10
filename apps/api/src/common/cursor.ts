import { BadRequestException } from "@nestjs/common";
import { isExactTime, type PageAfter } from "@designos/db";
import { z } from "zod";

/**
 * Page cursors of the lists that are ordered by creation time. A cursor is opaque to the caller: base64url of
 * "exact time|id" of the last item of the page before (see `paging.ts` in @designos/db for why the time is exact).
 */
export const encodeCursor = (...parts: string[]): string =>
  Buffer.from(parts.join("|"), "utf8").toString("base64url");

const invalid = (): BadRequestException =>
  new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });

/** The parts of a cursor; anything but exactly `count` parts is refused. */
export function cursorParts(cursor: string, count: number): string[] {
  const parts = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (parts.length !== count) throw invalid();
  return parts;
}

/** Checks the "time" and "id" parts of a cursor. */
export function pageBoundary(at: string | undefined, id: string | undefined): PageAfter {
  if (!at || !id || !isExactTime(at) || !z.uuid().safeParse(id).success) throw invalid();
  return { at, id };
}

/** Reads a plain "time|id" cursor. */
export function decodeCursor(cursor: string): PageAfter {
  const [at, id] = cursorParts(cursor, 2);
  return pageBoundary(at, id);
}
