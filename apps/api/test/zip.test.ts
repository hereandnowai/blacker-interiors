import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { zip, zipName } from "../src/common/zip.js";

/** Reads an archive back by its own directory: the names, and each file's bytes checked against its checksum. */
function unzip(archive: Buffer): Record<string, Buffer> {
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files: Record<string, Buffer> = {};
  for (let i = 0; i < count; i += 1) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const sum = archive.readUInt32LE(at + 16);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    expect(archive.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const body = archive.subarray(start, start + size);
    expect(crc32(body)).toBe(sum);
    files[name] = Buffer.from(body);
    at += 46 + nameLength;
  }
  return files;
}

describe("a zip written here", () => {
  it("holds every file as it is, under its name, in any language", () => {
    const files = [
      { name: "documents/C-2026-0001-en.pdf", body: Buffer.from("%PDF-1.7 contract") },
      { name: "photos/2026-10-10-சமையலறை.jpg", body: Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]) },
      { name: "empty.txt", body: Buffer.alloc(0) },
    ];
    const read = unzip(zip(files));
    expect(Object.keys(read)).toEqual(files.map((f) => f.name));
    for (const file of files) expect(Buffer.compare(read[file.name] ?? Buffer.alloc(1), file.body)).toBe(0);
    expect(Object.keys(unzip(zip([])))).toEqual([]);
    // The same files give the same archive, byte for byte.
    expect(Buffer.compare(zip(files), zip(files))).toBe(0);
  });

  it("keeps two files of one name apart, and keeps names inside the archive", () => {
    const body = Buffer.from("x");
    expect(
      Object.keys(
        unzip(
          zip([
            { name: "photos/site.jpg", body },
            { name: "photos/site.jpg", body },
            { name: "photos/site.jpg", body },
            { name: "../../etc/passwd", body },
            { name: "a\\b/./c.txt", body },
            { name: "///", body },
          ]),
        ),
      ),
    ).toEqual([
      "photos/site.jpg",
      "photos/site (2).jpg",
      "photos/site (3).jpg",
      "etc/passwd",
      "a/b/c.txt",
      "file",
    ]);
    expect(zipName("  folder / name.pdf ")).toBe("folder/name.pdf");
    expect(zipName("bad\u0000name\u0007.pdf")).toBe("badname.pdf");
  });

  it("is read by the system's own unzip", () => {
    const dir = mkdtempSync(join(tmpdir(), "designos-zip-"));
    try {
      const path = join(dir, "pack.zip");
      writeFileSync(path, zip([{ name: "documents/a.txt", body: Buffer.from("hello") }]));
      let listed: string;
      try {
        listed = execFileSync("unzip", ["-p", path, "documents/a.txt"], { encoding: "utf8" });
      } catch (err) {
        // A machine without unzip: the check above has read the archive already.
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
        throw err;
      }
      expect(listed).toBe("hello");
      expect(readFileSync(path).length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
