import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import {
  coverBoxes,
  coverFor,
  createMockOcr,
  createOcrProvider,
  createTesseractOcr,
  findPersonalText,
  MAX_SIDE,
  OCR_LANGUAGES,
  PictureError,
  prepare,
  redactSelfTest,
} from "../src/index.js";

/** A made-up plan: two rooms with their labels and sizes, and a title block with a person's details. */
const PLAN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900">
<rect width="100%" height="100%" fill="white"/>
<rect x="60" y="60" width="800" height="560" fill="none" stroke="black" stroke-width="6"/>
<line x1="460" y1="60" x2="460" y2="620" stroke="black" stroke-width="6"/>
<g font-family="Helvetica, Arial, sans-serif" fill="black">
<text x="130" y="300" font-size="34">BED ROOM</text><text x="130" y="350" font-size="30">3048 x 3658</text>
<text x="540" y="300" font-size="34">KITCHEN</text><text x="540" y="350" font-size="30">2591 x 3048</text>
<text x="920" y="120" font-size="30">FLAT NO. 213/4</text>
<text x="920" y="170" font-size="28">3 Bed + 3 Toi  1450 sq.ft</text>
<text x="920" y="260" font-size="28">Owner: Mr. Ramesh Kumar</text>
<text x="920" y="310" font-size="28">Ph: 98765 43210</text>
<text x="920" y="360" font-size="26">ramesh.kumar@example.com</text>
<text x="920" y="410" font-size="26">No. 14, Gandhi Street, Adyar</text>
<text x="920" y="455" font-size="26">Chennai 600020</text>
</g></svg>`;
const plan = (): Promise<Buffer> => sharp(Buffer.from(PLAN_SVG)).png().toBuffer();
const pixel = async (png: Uint8Array, x: number, y: number): Promise<number[]> => {
  const { data } = await sharp(png)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return [...data.subarray(0, 3)];
};
const ocr = createTesseractOcr(["eng"]);
afterAll(() => ocr.close());

describe("a picture made ready", () => {
  it("is a PNG no larger than the working size, cut to the person's crop", async () => {
    const whole = await prepare(await plan());
    expect([whole.width, whole.height]).toEqual([1400, 900]);
    const large = await sharp({ create: { width: 6000, height: 1500, channels: 3, background: "white" } })
      .jpeg()
      .toBuffer();
    const sized = await prepare(large);
    expect([sized.width, sized.height]).toEqual([MAX_SIDE, 750]);
    // The left 60% of the picture: the drawing without the title block.
    const cut = await prepare(await plan(), { left: 0, top: 0, width: 0.6, height: 1 });
    expect([cut.width, cut.height]).toEqual([840, 900]);
    // A crop that reaches outside the picture is cut to it.
    const over = await prepare(await plan(), { left: 0.5, top: 0.5, width: 2, height: 2 });
    expect([over.width, over.height]).toEqual([700, 450]);
  });

  it("refuses what is not a picture", async () => {
    await expect(prepare(new TextEncoder().encode("not a picture"))).rejects.toBeInstanceOf(PictureError);
  });

  it("is covered with flat grey where a box is, and untouched everywhere else", async () => {
    const picture = await prepare(await plan());
    const covered = await coverBoxes(picture, [
      { x0: 915.4, y0: 235, x1: 1265, y1: 265.2 },
      { x0: -50, y0: 880, x1: 20, y1: 2000 }, // reaches outside: cut to the picture
      { x0: 500, y0: 500, x1: 500, y1: 520 }, // nothing wide: ignored
    ]);
    expect([covered.width, covered.height]).toEqual([1400, 900]);
    expect(await pixel(covered.bytes, 1000, 250)).toEqual([143, 143, 143]);
    expect(await pixel(covered.bytes, 10, 890)).toEqual([143, 143, 143]);
    expect(await pixel(covered.bytes, 1000, 150)).toEqual(await pixel(picture.bytes, 1000, 150));
    expect(await pixel(covered.bytes, 500, 510)).toEqual([255, 255, 255]);
    // With nothing to cover, the picture comes back as it was.
    expect(await coverBoxes(picture, [])).toBe(picture);
  });
});

describe("a plan read on our own server and covered", () => {
  it("has the name, the phone, the e-mail and the address covered, and the plan's own text untouched (PRD 12.4)", async () => {
    const found = await findPersonalText(ocr, await plan());
    expect(found.flagged.map((f) => f.kind).sort()).toEqual(["address", "address", "email", "name", "phone"]);
    expect(found.assessment).toMatchObject({ decision: "clear", why: null });
    expect(found.assessment.confidence).toBeGreaterThan(80);

    // Read the covered picture again: nothing personal can be read from it any more, and the plan still can.
    const covered = await coverFor(
      found.prepared,
      found.flagged.map((f) => f.box),
    );
    const again = (await ocr.read(covered.bytes)).lines.flatMap((l) => l.words.map((w) => w.text)).join(" ");
    for (const gone of [
      "Ramesh",
      "Kumar",
      "98765",
      "43210",
      "ramesh.kumar",
      "example.com",
      "Gandhi",
      "Adyar",
      "Chennai",
      "600020",
    ])
      expect(again).not.toContain(gone);
    for (const kept of ["213/4", "BED", "ROOM", "KITCHEN", "3048", "3658", "2591", "1450", "Toi"])
      expect(again).toContain(kept);
  }, 60_000);

  it("covers a name it was told of, wherever it stands", async () => {
    const svg = PLAN_SVG.replace("FLAT NO. 213/4", "LAKSHMI VILLA 213/4");
    const image = await sharp(Buffer.from(svg)).png().toBuffer();
    const untold = await findPersonalText(ocr, image);
    const told = await findPersonalText(ocr, image, { knownNames: ["Lakshmi Narayanan"] });
    expect(told.flagged.length).toBe(untold.flagged.length + 1);
  }, 60_000);

  it("goes to a person when nothing could be read", async () => {
    const blank = await sharp({ create: { width: 800, height: 600, channels: 3, background: "white" } })
      .png()
      .toBuffer();
    const found = await findPersonalText(ocr, blank);
    expect(found.flagged).toEqual([]);
    expect(found.assessment).toMatchObject({ decision: "review", why: "little_text" });
  }, 60_000);

  it("reads only the part the person kept", async () => {
    // Cropped to the drawing, the title block is not there to be read at all.
    const found = await findPersonalText(ocr, await plan(), {
      crop: { left: 0, top: 0, width: 0.62, height: 1 },
    });
    expect(found.flagged).toEqual([]);
    expect(found.prepared.width).toBe(868);
    expect(found.assessment.decision).toBe("clear");
  }, 60_000);
});

describe("the four scripts", () => {
  it("are all installed beside the package, and reading with all of them still finds what is personal", async () => {
    const all = createTesseractOcr(OCR_LANGUAGES);
    try {
      const found = await findPersonalText(all, await plan());
      const kinds = new Set(found.flagged.map((f) => f.kind));
      for (const kind of ["name", "phone", "email", "address"]) expect(kinds).toContain(kind);
    } finally {
      await all.close();
    }
  }, 120_000);
});

describe("the self-test an installation runs", () => {
  it("draws, reads, covers and reads again", async () => {
    expect(await redactSelfTest()).toMatch(
      /^redact selftest ok: \d+ box\(es\), reading \d+% sure, 4 scripts$/,
    );
  }, 120_000);
});

describe("the stand-in reader", () => {
  it("answers with what it was given, and the factory makes either kind", async () => {
    const words = [{ text: "Ph:", confidence: 96, box: { x0: 0, y0: 0, x1: 30, y1: 20 } }];
    const mock = createMockOcr([{ words }]);
    expect(mock.name).toBe("mock");
    expect(await mock.read(new Uint8Array())).toEqual({ lines: [{ words }] });
    await mock.close();
    expect(createOcrProvider({ provider: "mock" }).name).toBe("mock");
    const real = createOcrProvider({ provider: "tesseract", languages: ["eng"] });
    expect(real.name).toBe("tesseract");
    // Closing a reader that never read is nothing.
    await real.close();
  });
});
