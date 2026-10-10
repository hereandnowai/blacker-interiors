/**
 * Files people attach to records (Phase 4 S4: the signed copy of a contract; later the proof of a payment). What
 * may be attached, how large, and how a file is recognised. A file is what its first bytes say it is, never what
 * its name or the browser claims.
 */
export const ATTACHMENT_KINDS = [
  "contract_signed_copy",
  "payment_proof",
  "site_photo",
  "site_item_photo",
  "floor_plan_source",
  "design_picture",
] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];
export const UPLOAD_EXTENSION: Record<UploadType, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** The largest file that is taken: a scan of a signed contract of some pages, or a photograph of a page (P4-Q15). */
export const UPLOAD_MAX_BYTES = 10_000_000;
/** How many files one record may carry (a signed contract photographed page by page). */
export const ATTACHMENTS_MAX = 10;

/** What a file really is, from its first bytes; null when it is none of the kinds that may be attached. */
export function sniffUploadType(bytes: Uint8Array): UploadType | null {
  const starts = (...signature: number[]): boolean => signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"; // %PDF-
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  return null;
}

/**
 * A file's name as it is kept and handed back: without any folder, without characters that mean something to a
 * file system or a header, at most 120 characters, and ending in the extension of what the file really is.
 */
export function safeFileName(name: string, type: UploadType): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  const stem = last
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .normalize("NFC")
    .replace(/[\p{Cc}"<>:|?*;%]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 110)
    .trim();
  return `${stem || "file"}.${UPLOAD_EXTENSION[type]}`;
}
