import sharp from "sharp";
import { createTesseractOcr, OCR_LANGUAGES } from "./ocr.js";
import { coverBoxes, prepare } from "./picture.js";
import { assess, flagPersonalText } from "./rules.js";

/**
 * Proves that this installation can cover personal text: draws a small plan with a phone number on it, reads it
 * with every installed script, covers what the rules flag and reads it again. It needs no database, no queue
 * and no network, so it can be run in a freshly built worker image with the network switched off, which also
 * shows that nothing is fetched. Throws with the reason when anything is missing.
 */
export async function redactSelfTest(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420"><rect width="100%" height="100%" fill="white"/>
<g font-family="DejaVu Sans, Helvetica, Arial, sans-serif" fill="black">
<text x="60" y="110" font-size="40">BED ROOM</text><text x="60" y="170" font-size="34">3048 x 3658</text>
<text x="60" y="270" font-size="34">FLAT NO. 213/4</text><text x="60" y="340" font-size="34">Ph: 98765 43210</text>
</g></svg>`;
  const picture = await prepare(await sharp(Buffer.from(svg)).png().toBuffer());
  const ocr = createTesseractOcr(OCR_LANGUAGES);
  try {
    const { lines } = await ocr.read(picture.bytes);
    const flagged = flagPersonalText(lines);
    if (!flagged.some((f) => f.kind === "phone"))
      throw new Error("the phone number on the test picture was not found (is a font installed?)");
    const covered = await coverBoxes(
      picture,
      flagged.map((f) => f.box),
    );
    const again = (await ocr.read(covered.bytes)).lines.flatMap((l) => l.words.map((w) => w.text)).join(" ");
    if (again.includes("98765") || again.includes("43210"))
      throw new Error("the phone number can still be read from the covered picture");
    if (!again.includes("213/4")) throw new Error("the unit's label was lost from the covered picture");
    return `redact selftest ok: ${String(flagged.length)} box(es), reading ${String(assess(lines, flagged).confidence)}% sure, ${String(OCR_LANGUAGES.length)} scripts`;
  } finally {
    await ocr.close();
  }
}
