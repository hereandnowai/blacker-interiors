/**
 * Wall-clock time in a workspace's time zone, to and from an instant. A `datetime-local` field carries no zone, and the
 * people using a workspace mean its own clock, wherever the server or their browser happens to be. Uses only Intl.
 */
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value.length > 0;
  } catch {
    return false;
  }
}

/** The wall-clock fields of an instant in a zone, as if they were UTC (so they can be compared by subtraction). */
export function wallClockAsUtc(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

/**
 * `2026-10-12T10:30` on the clock of `timeZone` as an instant; null when the text is not a real date and time. A time
 * skipped by a clock change (spring forward) resolves to the instant an hour later, and a repeated one to the second.
 */
export function zonedToUtc(local: string, timeZone: string): Date | null {
  const m = LOCAL.exec(local.trim());
  if (!m || !isTimeZone(timeZone)) return null;
  const part = (index: number): number => Number(m[index] ?? "0");
  const [year, month, day, hour, minute] = [part(1), part(2), part(3), part(4), part(5)];
  const wanted = Date.UTC(year, month - 1, day, hour, minute, part(6));
  const check = new Date(wanted);
  // Date.UTC rolls 31 February into March; a date that does not survive the round trip was never a real one.
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || check.getUTCHours() !== hour)
    return null;
  // Two passes: the offset at the first guess can differ from the offset at the answer near a clock change.
  let guess = wanted - (wallClockAsUtc(new Date(wanted), timeZone) - wanted);
  guess = wanted - (wallClockAsUtc(new Date(guess), timeZone) - guess);
  return new Date(guess);
}

/** An instant as `YYYY-MM-DDTHH:mm` on the clock of `timeZone`, the value a `datetime-local` field expects. */
export function utcToZonedInput(at: Date, timeZone: string): string {
  return new Date(wallClockAsUtc(at, timeZone)).toISOString().slice(0, 16);
}
