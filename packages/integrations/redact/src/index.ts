import { type OcrProvider } from "./ocr.js";
import { coverBoxes, prepare, type Crop, type Picture } from "./picture.js";
import { assess, flagPersonalText, type Assessment, type Box, type Flagged } from "./rules.js";

export {
  createMockOcr,
  createOcrProvider,
  createTesseractOcr,
  OCR_LANGUAGES,
  type OcrLanguage,
  type OcrProvider,
  type OcrResult,
} from "./ocr.js";
export { coverBoxes, MAX_SIDE, PictureError, prepare, type Crop, type Picture } from "./picture.js";
export { redactSelfTest } from "./selftest.js";
export {
  assess,
  flagPersonalText,
  runsOf,
  type Assessment,
  type Box,
  type Flagged,
  type OcrLine,
  type OcrWord,
  type PersonalKind,
} from "./rules.js";

export interface Redaction {
  /** The picture as it was read: turned, cropped, sized. Never sent anywhere. */
  prepared: Picture;
  /** What was found to be personal, and where. */
  flagged: Flagged[];
  /** Whether the result may be sent without a person looking first. */
  assessment: Assessment;
}

/**
 * Reads a floor plan picture and says what on it is personal (ADR-0011): the first half of the redaction, which
 * a person may then correct. Nothing is covered yet; `coverFor` does that with the boxes that were decided on.
 */
export async function findPersonalText(
  ocr: OcrProvider,
  image: Uint8Array,
  options: { crop?: Crop; knownNames?: readonly string[] } = {},
): Promise<Redaction> {
  const prepared = await prepare(image, options.crop);
  const { lines } = await ocr.read(prepared.bytes);
  const flagged = flagPersonalText(lines, options.knownNames ? { knownNames: options.knownNames } : {});
  return { prepared, flagged, assessment: assess(lines, flagged) };
}

/** The picture that may leave: the prepared picture with every box covered. */
export const coverFor = (prepared: Picture, boxes: readonly Box[]): Promise<Picture> =>
  coverBoxes(prepared, boxes);
