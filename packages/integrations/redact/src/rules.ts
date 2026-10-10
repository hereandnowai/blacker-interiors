/**
 * What on a floor plan picture is personal, and what is plan information (ADR-0011; PRD 7.5, 12.4). Pure rules on
 * the words that OCR found: no model, no network. Personal text is a person's name, a phone number, an e-mail
 * address, a street address or an identity number; it is covered before anything may be sent to AI. Plan
 * information stays: the unit's label (213/4), its configuration (3 Bed + 3 Toi), areas, room labels, dimensions.
 *
 * The rules lean towards covering: a covered room label costs a correction by hand, an uncovered phone number
 * is a breach. Where the reading itself is doubtful, the picture goes to a person instead (see `assess`).
 */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrWord {
  text: string;
  /** How sure the reading is, 0 to 100. */
  confidence: number;
  box: Box;
}
/** A line of text as OCR saw it. It may run across the drawing and the title block beside it. */
export interface OcrLine {
  words: OcrWord[];
}
export type PersonalKind = "phone" | "email" | "id_number" | "name" | "address";
export interface Flagged {
  kind: PersonalKind;
  box: Box;
}

const HONORIFICS = new Set([
  "mr",
  "mrs",
  "ms",
  "miss",
  "dr",
  "m/s",
  "shri",
  "sri",
  "smt",
  "thiru",
  "tmt",
  "er",
]);
const NAME_LABELS = new Set(["owner", "client", "customer", "name", "attn", "attention", "contact"]);
const PHONE_LABELS = new Set(["ph", "phone", "tel", "mob", "mobile", "cell", "whatsapp", "contact"]);
const STREET_WORDS = new Set([
  "street",
  "st",
  "road",
  "rd",
  "nagar",
  "colony",
  "avenue",
  "ave",
  "lane",
  "salai",
  "layout",
  "cross",
  "extension",
  "extn",
  "village",
  "taluk",
  "district",
  "apartments",
  "apartment",
  "towers",
  "residency",
]);
/** Words of a plan itself: never taken for a name or a part of an address. */
const PLAN_WORDS = new Set([
  "bed",
  "bedroom",
  "room",
  "master",
  "guest",
  "kids",
  "kitchen",
  "toilet",
  "toi",
  "bath",
  "bathroom",
  "living",
  "dining",
  "hall",
  "balcony",
  "utility",
  "wash",
  "pooja",
  "puja",
  "store",
  "foyer",
  "lobby",
  "lift",
  "stair",
  "staircase",
  "entry",
  "entrance",
  "passage",
  "corridor",
  "wardrobe",
  "study",
  "sitout",
  "terrace",
  "flat",
  "unit",
  "no",
  "floor",
  "plan",
  "bhk",
  "sq.ft",
  "sqft",
  "sq.m",
  "sqm",
  "area",
  "carpet",
  "built-up",
  "north",
  "south",
  "east",
  "west",
  "scale",
  "x",
]);

const bare = (text: string): string =>
  text
    .toLowerCase()
    .replace(/^[^a-z0-9/@+]+|[^a-z0-9/@+.]+$/g, "")
    .replace(/[.:,;]+$/, "");
const digitsOf = (text: string): string => text.replace(/\D/g, "");
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
/** A measure as plans write it: 10'6", 3.2 m, 1200mm, 12x10. Never a phone number. */
const MEASURE = /['"′″]|^\d+(\.\d+)?\s?(mm|cm|m|ft|in)$|^\d+(\.\d+)?x\d+(\.\d+)?$/i;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const EMIRATES_ID = /^784-?\d{4}-?\d{7}-?\d$/;
const PASSPORT = /^[A-Z]\d{7}$/;
// A capital letter, or a letter of a script that has no capitals (Tamil, Arabic, Devanagari).
const startsUpper = (text: string): boolean =>
  /^(?:\p{Lu}|\p{Script=Tamil}|\p{Script=Arabic}|\p{Script=Devanagari})/u.test(text);
const isPlanWord = (text: string): boolean => PLAN_WORDS.has(bare(text)) || MEASURE.test(text);

/**
 * Splits OCR's lines where there is a wide gap: a line that runs across the drawing into the title block is
 * several runs, and a rule looks at one run at a time, so that a label in the drawing never makes the text beside
 * it personal or the other way round.
 */
export function runsOf(lines: readonly OcrLine[]): OcrWord[][] {
  const runs: OcrWord[][] = [];
  for (const line of lines) {
    let run: OcrWord[] = [];
    for (const word of line.words) {
      if (word.text.trim() === "") continue;
      const before = run.at(-1);
      const height = Math.max(word.box.y1 - word.box.y0, 1);
      if (before && word.box.x0 - before.box.x1 > height * 2.5) {
        runs.push(run);
        run = [];
      }
      run.push(word);
    }
    if (run.length > 0) runs.push(run);
  }
  return runs;
}

const cover = (words: readonly OcrWord[], pad = 3): Box => ({
  x0: Math.min(...words.map((w) => w.box.x0)) - pad,
  y0: Math.min(...words.map((w) => w.box.y0)) - pad,
  x1: Math.max(...words.map((w) => w.box.x1)) + pad,
  y1: Math.max(...words.map((w) => w.box.y1)) + pad,
});

function flagRun(run: readonly OcrWord[], known: ReadonlySet<string>): Map<number, PersonalKind> {
  const flags = new Map<number, PersonalKind>();
  const mark = (from: number, to: number, kind: PersonalKind): void => {
    for (let i = from; i < to; i += 1) if (!flags.has(i)) flags.set(i, kind);
  };
  const plain = run.map((w) => bare(w.text));

  run.forEach((word, i) => {
    const text = word.text.trim();
    const upper = text.replace(/[.,;:]+$/, "").toUpperCase();
    if (EMAIL.test(text)) mark(i, i + 1, "email");
    if (PAN.test(upper) || GSTIN.test(upper) || EMIRATES_ID.test(upper) || PASSPORT.test(upper))
      mark(i, i + 1, "id_number");
    if (known.has(plain[i] ?? "")) mark(i, i + 1, "name");
  });

  // Digits that run on over several words: a phone number (8 to 13 digits), or an Aadhaar number (12 in fours).
  for (let i = 0; i < run.length; i += 1) {
    if (MEASURE.test(run[i]?.text ?? "") || !/^[+(]?\d[\d\s()+-]*$/.test(run[i]?.text.trim() ?? "")) continue;
    let end = i;
    let digits = "";
    while (
      end < run.length &&
      /^[+(]?\d[\d\s()+-]*$/.test(run[end]?.text.trim() ?? "") &&
      digits.length < 14
    ) {
      digits += digitsOf(run[end]?.text ?? "");
      end += 1;
    }
    const labelled = i > 0 && PHONE_LABELS.has(plain[i - 1] ?? "");
    const fours = run.slice(i, end).every((w) => /^\d{4}$/.test(w.text.trim()));
    if (digits.length === 12 && fours && end - i === 3) mark(i, end, "id_number");
    else if (digits.length >= 8 && digits.length <= 13) mark(i, end, "phone");
    else if (labelled && digits.length >= 6) mark(i, end, "phone");
    i = end - 1;
  }

  // A name: after a title (Mr., Dr., M/s) or a label (Owner:, Client:), the words that follow.
  for (let i = 0; i < run.length; i += 1) {
    const title = HONORIFICS.has(plain[i] ?? "");
    const label = NAME_LABELS.has(plain[i] ?? "") && /[:-]$/.test(run[i]?.text.trim() ?? "");
    if (!title && !label) continue;
    let end = i + 1;
    while (
      end < run.length &&
      end - i <= 5 &&
      !isPlanWord(run[end]?.text ?? "") &&
      !/\d{3,}/.test(run[end]?.text ?? "")
    ) {
      // After a label any word counts; after a title only words that start like a name, or another title.
      if (title && !label && !startsUpper(run[end]?.text ?? "") && !HONORIFICS.has(plain[end] ?? "")) break;
      end += 1;
    }
    if (end > i + 1) mark(title ? i : i + 1, end, "name");
  }

  // An address: a run with a street word and something beside it, or a place with a postal code after it.
  const street = plain.some((w, i) => STREET_WORDS.has(w) && !isPlanWord(run[i]?.text ?? ""));
  const others = run.filter((w) => !isPlanWord(w.text)).length;
  if (street && others >= 2) mark(0, run.length, "address");
  for (let i = 1; i < run.length; i += 1) {
    const code =
      /^\d{6}$/.test(digitsOf(run[i]?.text ?? "")) && /^[\d\s-]+[.,]?$/.test(run[i]?.text.trim() ?? "");
    // Not a number that was already taken for something else (a short phone number after "Tel:").
    if (
      code &&
      !flags.has(i) &&
      !isPlanWord(run[i - 1]?.text ?? "") &&
      /^[^\d]+$/.test(run[i - 1]?.text.trim() ?? "")
    )
      mark(i - 1, i + 1, "address");
  }
  return flags;
}

/**
 * The boxes to cover. `knownNames` are names already on record for this job (the lead's, the client's): any word
 * of theirs of three letters or more is covered wherever it stands.
 */
export function flagPersonalText(
  lines: readonly OcrLine[],
  options: { knownNames?: readonly string[] } = {},
): Flagged[] {
  const known = new Set(
    (options.knownNames ?? [])
      .flatMap((name) => name.split(/\s+/))
      .map(bare)
      .filter((part) => part.length >= 3 && !PLAN_WORDS.has(part)),
  );
  const flagged: Flagged[] = [];
  for (const run of runsOf(lines)) {
    const flags = flagRun(run, known);
    // Neighbours of the same kind become one box, so that the gap between two words of a name is covered too.
    let start = -1;
    for (let i = 0; i <= run.length; i += 1) {
      const kind = flags.get(i);
      const open = start >= 0 ? flags.get(start) : undefined;
      if (open && kind !== open) {
        flagged.push({ kind: open, box: cover(run.slice(start, i)) });
        start = -1;
      }
      if (kind && start < 0) start = i;
    }
  }
  return flagged;
}

export interface Assessment {
  /** `clear`: covered and fit to be sent. `review`: a person looks first; nothing is sent. */
  decision: "clear" | "review";
  why: "little_text" | "low_confidence" | "unsure_personal" | "dense_text" | null;
  /** How sure the reading was over all, 0 to 100. */
  confidence: number;
}

const inside = (word: OcrWord, flagged: readonly Flagged[]): boolean =>
  flagged.some(
    (f) =>
      word.box.x0 >= f.box.x0 &&
      word.box.x1 <= f.box.x1 &&
      word.box.y0 >= f.box.y0 &&
      word.box.y1 <= f.box.y1,
  );

/**
 * Whether the reading can be trusted enough to send the covered picture without a person looking (PRD 12.4:
 * "low OCR confidence > job routed to staff review, no cloud call"). Doubt of any kind means review:
 * hardly any text was read (a plan has labels; none read means OCR could not read this picture), the reading
 * was unsure over all, something that may be a number or an address was read badly, or there is much text that
 * is neither plan information nor covered.
 */
export function assess(lines: readonly OcrLine[], flagged: readonly Flagged[]): Assessment {
  const words = lines.flatMap((line) => line.words).filter((w) => w.text.trim() !== "");
  const letters = words.reduce((n, w) => n + w.text.trim().length, 0);
  const confidence =
    letters === 0
      ? 0
      : Math.round(words.reduce((n, w) => n + w.confidence * w.text.trim().length, 0) / letters);
  const sure = words.filter((w) => w.confidence >= 60);
  if (sure.length < 3) return { decision: "review", why: "little_text", confidence };
  if (confidence < 70) return { decision: "review", why: "low_confidence", confidence };
  const doubtful = words.some(
    (w) =>
      w.confidence < 50 &&
      !inside(w, flagged) &&
      !MEASURE.test(w.text) &&
      (digitsOf(w.text).length >= 5 || w.text.includes("@")),
  );
  if (doubtful) return { decision: "review", why: "unsure_personal", confidence };
  const loose = words.filter(
    (w) => !inside(w, flagged) && !isPlanWord(w.text) && !/^[\d\s.,/+\-x×]+$/.test(w.text),
  );
  if (loose.length > 40 || (words.length >= 25 && loose.length * 2 > words.length))
    return { decision: "review", why: "dense_text", confidence };
  return { decision: "clear", why: null, confidence };
}
