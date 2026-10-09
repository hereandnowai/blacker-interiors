import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/**
 * Normalises a phone number as typed ("98842 25678", "+971 4 123 4567") to E.164, using the tenant's country when the
 * number has no country code. Returns null when it is not a valid number: callers reject it, they never store free text.
 */
export function toE164(raw: string, region: string): string | null {
  const parsed = parsePhoneNumberFromString(raw.trim(), region.trim().toUpperCase() as CountryCode);
  return parsed?.isValid() ? parsed.number : null;
}
