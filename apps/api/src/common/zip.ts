import { crc32 } from "node:zlib";

/**
 * A zip file written here, without a library: every file is stored as it is (PDFs and photos are compressed
 * already), which is the simplest form of the format and the one every unzip program reads. Names are UTF-8.
 * Files of 4 GB and more, and more than 65,535 files, need another form of the format and are refused.
 */
export interface ZipEntry {
  /** The path inside the archive, with forward slashes. */
  name: string;
  body: Uint8Array;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Names are UTF-8 (bit 11). */
const FLAGS = 0x0800;
/** 1 January 1980, midnight: the format's earliest day, used for every file so that the same files give the same archive. */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

/** A name that is safe inside an archive: no folder above it, no backslash, no control characters. */
export function zipName(name: string): string {
  const parts = name
    .replaceAll("\\", "/")
    .split("/")
    .map((part) => part.replace(/[\p{Cc}]/gu, "").trim())
    .filter((part) => part !== "" && part !== "." && part !== "..");
  return parts.join("/") || "file";
}

export function zip(entries: readonly ZipEntry[]): Buffer {
  if (entries.length > 0xffff) throw new Error("zip: too many files");
  const seen = new Map<string, number>();
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (entry.body.length >= 0xffffffff) throw new Error("zip: a file is too large");
    // Two files of one name would hide each other: the later one gets a number.
    const wanted = zipName(entry.name);
    const count = seen.get(wanted) ?? 0;
    seen.set(wanted, count + 1);
    const unique = count === 0 ? wanted : wanted.replace(/(\.[^./]+)?$/, ` (${String(count + 1)})$1`);
    const name = Buffer.from(unique, "utf8");
    const sum = crc32(entry.body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(FLAGS, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(entry.body.length, 18);
    local.writeUInt32LE(entry.body.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(CENTRAL, 0);
    header.writeUInt16LE(20, 4); // version made by
    header.writeUInt16LE(20, 6); // version needed
    header.writeUInt16LE(FLAGS, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(sum, 16);
    header.writeUInt32LE(entry.body.length, 20);
    header.writeUInt32LE(entry.body.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    chunks.push(local, name, Buffer.from(entry.body));
    offset += local.length + name.length + entry.body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, directory, end]);
}
