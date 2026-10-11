import { describe, expect, it } from "vitest";
import { qrCodeDataUri } from "../src/qr.js";

describe("a QR code a page carries in itself", () => {
  it("is a picture in the address itself, the same for the same text", () => {
    const uri = qrCodeDataUri("upi://pay?pa=blacker@okbank&pn=Blacker&am=100.00&cu=INR&tn=INV-1");
    expect(uri).toMatch(/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
    const svg = Buffer.from(uri.split(",")[1] ?? "", "base64").toString("utf8");
    expect(svg).toContain("<svg");
    expect(qrCodeDataUri("upi://pay?pa=blacker@okbank&pn=Blacker&am=100.00&cu=INR&tn=INV-1")).toBe(uri);
    expect(qrCodeDataUri("something else")).not.toBe(uri);
  });
});
