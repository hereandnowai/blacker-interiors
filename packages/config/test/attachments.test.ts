import { describe, expect, it } from "vitest";
import { safeFileName, sniffUploadType, UPLOAD_TYPES } from "../src/index.js";

describe("attached files", () => {
  it("are what their first bytes say they are", () => {
    expect(sniffUploadType(Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffUploadType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffUploadType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(
      "image/png",
    );
    // Not a picture or a PDF, whatever it is called: a web page, a program, an empty file.
    expect(sniffUploadType(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffUploadType(Buffer.from("MZ\u0090\u0000"))).toBeNull();
    expect(sniffUploadType(Buffer.from(" %PDF-1.7"))).toBeNull();
    expect(sniffUploadType(new Uint8Array())).toBeNull();
    expect(UPLOAD_TYPES).toHaveLength(3);
  });

  it("keep a plain name that ends in what the file really is", () => {
    expect(safeFileName("Signed contract.pdf", "application/pdf")).toBe("Signed contract.pdf");
    expect(safeFileName("C:\\Users\\asha\\Desktop\\scan 1.PDF", "application/pdf")).toBe("scan 1.pdf");
    expect(safeFileName("../../etc/passwd", "image/png")).toBe("passwd.png");
    // Called a picture, but a PDF: the name follows the content.
    expect(safeFileName("page.jpeg", "application/pdf")).toBe("page.pdf");
    expect(safeFileName('a"b<c>d:e|f?g*h;i%j.png', "image/png")).toBe("abcdefghij.png");
    expect(safeFileName("  ...hidden  ", "image/jpeg")).toBe("hidden.jpg");
    expect(safeFileName("", "image/jpeg")).toBe("file.jpg");
    expect(safeFileName("\u0000\n\t", "image/jpeg")).toBe("file.jpg");
    expect(safeFileName("கையொப்பம் பக்கம் 1.jpg", "image/jpeg")).toBe("கையொப்பம் பக்கம் 1.jpg");
    expect(safeFileName(`${"x".repeat(300)}.pdf`, "application/pdf")).toHaveLength(114);
  });
});
