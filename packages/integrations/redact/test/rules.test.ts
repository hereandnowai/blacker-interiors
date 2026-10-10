import { describe, expect, it } from "vitest";
import { assess, flagPersonalText, runsOf, type OcrLine, type OcrWord } from "../src/rules.js";

/** Words on one line, each as wide as its text, with single gaps unless a gap is given. */
function line(y: number, parts: (string | number)[], confidence = 95): OcrLine {
  const words: OcrWord[] = [];
  let x = 100;
  for (const part of parts) {
    if (typeof part === "number") {
      x += part;
      continue;
    }
    const width = part.length * 14;
    words.push({ text: part, confidence, box: { x0: x, y0: y, x1: x + width, y1: y + 24 } });
    x += width + 12;
  }
  return { words };
}
const kindsOf = (lines: OcrLine[], knownNames?: string[]) =>
  flagPersonalText(lines, knownNames ? { knownNames } : {}).map((f) => f.kind);
/** The texts that end up under a box. */
const covered = (lines: OcrLine[], knownNames?: string[]): string[] => {
  const flagged = flagPersonalText(lines, knownNames ? { knownNames } : {});
  return lines
    .flatMap((l) => l.words)
    .filter((w) =>
      flagged.some(
        (f) => w.box.x0 >= f.box.x0 && w.box.x1 <= f.box.x1 && w.box.y0 >= f.box.y0 && w.box.y1 <= f.box.y1,
      ),
    )
    .map((w) => w.text);
};

// The title block of the reference plan as OCR read it in a trial (a line may run from the drawing into the block).
const PLAN: OcrLine[] = [
  line(98, ["FLAT", "NO.", "213/4"]),
  line(150, ["3", "Bed", "+", "3", "Toi", "1450", "sq.ft"]),
  line(240, ["Owner:", "Mr.", "Ramesh", "Kumar"]),
  line(276, ["BED", "ROOM", 230, "KITCHEN", 235, "Ph:", "98765", "43210"]),
  line(323, ["10'0\"", "x", "12'0\"", 250, "8'6\"", "x", "10'0\"", 240, "ramesh.kumar@example.com"]),
  line(391, ["No.", "14,", "Gandhi", "Street,", "Adyar"]),
  line(436, ["Chennai", "600020"]),
];

describe("what is personal on a plan", () => {
  it("covers the name, the phone, the e-mail and the address, and leaves the plan's own words (PRD 12.4)", () => {
    expect(covered(PLAN)).toEqual([
      "Mr.",
      "Ramesh",
      "Kumar",
      "98765",
      "43210",
      "ramesh.kumar@example.com",
      "No.",
      "14,",
      "Gandhi",
      "Street,",
      "Adyar",
      "Chennai",
      "600020",
    ]);
    expect(kindsOf(PLAN)).toEqual(["name", "phone", "email", "address", "address"]);
    // The unit's label, its configuration, the area, the room labels and every dimension are untouched.
    for (const kept of [
      "213/4",
      "FLAT",
      "Bed",
      "Toi",
      "1450",
      "sq.ft",
      "BED",
      "ROOM",
      "KITCHEN",
      "10'0\"",
      "12'0\"",
      "8'6\"",
    ])
      expect(covered(PLAN)).not.toContain(kept);
    // The label that says whose name follows is not personal itself.
    expect(covered(PLAN)).not.toContain("Owner:");
  });

  it("looks at one run of words at a time, so the drawing and the title block do not mix", () => {
    const runs = runsOf(PLAN).map((run) => run.map((w) => w.text).join(" "));
    expect(runs).toContain("BED ROOM");
    expect(runs).toContain("KITCHEN");
    expect(runs).toContain("Ph: 98765 43210");
    expect(runsOf([{ words: [] }, line(0, ["  "])])).toEqual([]);
  });

  it("knows phone numbers however they are written, and never takes a measure or an area for one", () => {
    expect(kindsOf([line(0, ["+91", "98765", "43210"])])).toEqual(["phone"]);
    expect(kindsOf([line(0, ["044-2434", "5566"])])).toEqual(["phone"]);
    expect(kindsOf([line(0, ["Mob:", "9876543210"])])).toEqual(["phone"]);
    // A short number is a phone number only when it is said to be one.
    expect(kindsOf([line(0, ["Tel:", "243455"])])).toEqual(["phone"]);
    expect(kindsOf([line(0, ["1450", "sq.ft"])])).toEqual([]);
    expect(kindsOf([line(0, ["3000", "x", "3600"])])).toEqual([]);
    expect(kindsOf([line(0, ["1200mm", "2400mm"])])).toEqual([]);
    expect(kindsOf([line(0, ["12'6\"", "x", "10'0\""])])).toEqual([]);
    expect(kindsOf([line(0, ["213/4"])])).toEqual([]);
  });

  it("knows identity numbers", () => {
    expect(kindsOf([line(0, ["Aadhaar", "1234", "5678", "9012"])])).toEqual(["id_number"]);
    expect(kindsOf([line(0, ["PAN:", "ABCDE1234F"])])).toEqual(["id_number"]);
    expect(kindsOf([line(0, ["GSTIN", "33ABCDE1234F1Z5"])])).toEqual(["id_number"]);
    expect(kindsOf([line(0, ["784-1987-1234567-1"])])).toEqual(["id_number"]);
    expect(kindsOf([line(0, ["Passport", "K1234567"])])).toEqual(["id_number"]);
  });

  it("knows a name by its title or its label, and a name it was told of", () => {
    expect(covered([line(0, ["Dr.", "Anitha", "Raj", "living", "room"])])).toEqual(["Dr.", "Anitha", "Raj"]);
    expect(covered([line(0, ["M/s", "Sundaram", "Builders"])])).toEqual(["M/s", "Sundaram", "Builders"]);
    expect(covered([line(0, ["Client:", "anitha", "raj"])])).toEqual(["anitha", "raj"]);
    // A title with nothing like a name after it is left alone, and so is a label without its colon.
    expect(covered([line(0, ["Mr.", "bedroom"])])).toEqual([]);
    expect(covered([line(0, ["Name", "board"])])).toEqual([]);
    // Told that the lead is Lakshmi Narayanan, her name is covered wherever it stands; short and plan words never.
    const told = [line(0, ["LAKSHMI", "RESIDENCE"]), line(40, ["Hall", "for", "Narayanan,"])];
    expect(covered(told, ["Lakshmi Narayanan", "Hall Li"])).toEqual(["LAKSHMI", "Narayanan,"]);
    expect(kindsOf(told, ["Lakshmi Narayanan"])).toEqual(["name", "name"]);
  });

  it("knows an address by its street word or its postal code, and not a room by the same word", () => {
    expect(covered([line(0, ["12", "Cross", "Street", "Mylapore"])])).toEqual([
      "12",
      "Cross",
      "Street",
      "Mylapore",
    ]);
    expect(covered([line(0, ["Anna", "Nagar", "West"])])).toEqual(["Anna", "Nagar", "West"]);
    expect(covered([line(0, ["Coimbatore", "641001."])])).toEqual(["Coimbatore", "641001."]);
    // A street word alone, or beside plan words only, is not an address.
    expect(covered([line(0, ["ROAD"])])).toEqual([]);
    expect(covered([line(0, ["Area", "600020"])])).toEqual([]);
  });

  it("puts one box over words that belong together, a little larger than the words", () => {
    const [name] = flagPersonalText([line(240, ["Owner:", "Mr.", "Ramesh", "Kumar"])]);
    // "Mr." starts after "Owner:" (6 letters of 14 and a gap of 12); the box ends after "Kumar".
    expect(name).toEqual({
      kind: "name",
      box: { x0: 100 + 84 + 12 - 3, y0: 237, x1: 100 + 84 + 12 + 42 + 12 + 84 + 12 + 70 + 3, y1: 267 },
    });
  });
});

describe("whether the reading can be trusted", () => {
  it("is clear when the plan was read well", () => {
    expect(assess(PLAN, flagPersonalText(PLAN))).toEqual({ decision: "clear", why: null, confidence: 95 });
  });

  it("sends the picture to a person when hardly anything could be read", () => {
    expect(assess([], [])).toEqual({ decision: "review", why: "little_text", confidence: 0 });
    const faint = [line(0, ["BED", "ROOM"], 40), line(40, ["KITCHEN"], 90)];
    expect(assess(faint, [])).toMatchObject({ decision: "review", why: "little_text" });
  });

  it("sends it to a person when the reading was unsure over all (PRD 12.4)", () => {
    const unsure = PLAN.map((l) => ({ words: l.words.map((w) => ({ ...w, confidence: 62 })) }));
    expect(assess(unsure, flagPersonalText(unsure))).toEqual({
      decision: "review",
      why: "low_confidence",
      confidence: 62,
    });
  });

  it("sends it to a person when something that may be a number or an address was read badly", () => {
    const smudged = [...PLAN, line(500, ["9876S4321O"], 35)];
    expect(assess(smudged, flagPersonalText(smudged))).toMatchObject({
      decision: "review",
      why: "unsure_personal",
    });
    const mail = [...PLAN, line(500, ["rarnesh@exarnple"], 30)];
    expect(assess(mail, flagPersonalText(mail))).toMatchObject({
      decision: "review",
      why: "unsure_personal",
    });
    // A badly read dimension is not a worry of this kind, nor is a badly read word that is covered anyway.
    const dimension = [...PLAN, line(500, ["10'0\"123456"], 35)];
    expect(assess(dimension, flagPersonalText(dimension)).decision).toBe("clear");
    const coveredAnyway = [...PLAN.slice(0, 3), line(276, ["Ph:", "98765", "43210"], 40), ...PLAN.slice(4)];
    expect(assess(coveredAnyway, flagPersonalText(coveredAnyway)).decision).toBe("clear");
  });

  it("sends it to a person when there is much text that is neither the plan's nor covered", () => {
    const prose = Array.from({ length: 6 }, (_, i) =>
      line(500 + i * 30, ["this", "sale", "deed", "is", "made", "between", "the", "parties"]),
    );
    expect(assess([...PLAN, ...prose], flagPersonalText([...PLAN, ...prose]))).toMatchObject({
      decision: "review",
      why: "dense_text",
    });
    // A few words of a legend are fine.
    const legend = [line(500, ["All", "dimensions", "are", "in", "feet"])];
    expect(assess([...PLAN, ...legend], flagPersonalText([...PLAN, ...legend])).decision).toBe("clear");
  });
});
