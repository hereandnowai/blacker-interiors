import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createWorker, OEM } from "tesseract.js";
import type { OcrLine } from "./rules.js";

/**
 * Reading the text of a picture on our own server (ADR-0011): Tesseract, an OCR engine under the Apache licence,
 * through `tesseract.js`. It is not an AI provider and calls nobody: the engine and the language data are files
 * of this installation, and reading works with the network switched off.
 */
export interface OcrResult {
  lines: OcrLine[];
}
export interface OcrProvider {
  readonly name: "tesseract" | "mock";
  read(png: Uint8Array): Promise<OcrResult>;
  close(): Promise<void>;
}

/** The scripts a plan's lettering may be in: English, Tamil, Hindi, Arabic. */
export const OCR_LANGUAGES = ["eng", "tam", "hin", "ara"] as const;
export type OcrLanguage = (typeof OCR_LANGUAGES)[number];

/** A stand-in for tests and development: answers with the lines it was given, whatever the picture. */
export function createMockOcr(lines: readonly OcrLine[] = []): OcrProvider {
  return {
    name: "mock",
    read: () => Promise.resolve({ lines: lines.map((line) => ({ words: [...line.words] })) }),
    close: () => Promise.resolve(),
  };
}

/**
 * Tesseract with the language data that is installed beside this package. The data of each language is a
 * package of its own; the engine wants one folder, so a folder of links is made in the temporary directory
 * (the only place a container may write to) and removed again on `close`. Nothing is fetched and nothing is
 * cached anywhere else.
 */
export function createTesseractOcr(languages: readonly OcrLanguage[] = ["eng"]): OcrProvider {
  const require = createRequire(import.meta.url);
  let started: Promise<{ worker: Awaited<ReturnType<typeof createWorker>>; dir: string }> | null = null;
  const start = (): NonNullable<typeof started> => {
    started ??= (async () => {
      const dir = mkdtempSync(join(tmpdir(), "designos-ocr-"));
      for (const language of languages) {
        const home = dirname(require.resolve(`@tesseract.js-data/${language}/package.json`));
        symlinkSync(
          join(home, "4.0.0_best_int", `${language}.traineddata.gz`),
          join(dir, `${language}.traineddata.gz`),
        );
      }
      const worker = await createWorker([...languages], OEM.LSTM_ONLY, {
        langPath: dir,
        cachePath: dir,
        cacheMethod: "none",
        gzip: true,
      });
      return { worker, dir };
    })();
    return started;
  };
  return {
    name: "tesseract",
    async read(png) {
      const { worker } = await start();
      const { data } = await worker.recognize(Buffer.from(png), {}, { blocks: true });
      const lines: OcrLine[] = [];
      for (const block of data.blocks ?? [])
        for (const paragraph of block.paragraphs)
          for (const line of paragraph.lines)
            lines.push({
              words: line.words.map((word) => ({
                text: word.text,
                confidence: word.confidence,
                box: { x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1 },
              })),
            });
      return { lines };
    },
    async close() {
      if (!started) return;
      const { worker, dir } = await started;
      started = null;
      await worker.terminate();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function createOcrProvider(o: {
  provider: "tesseract" | "mock";
  languages?: readonly OcrLanguage[];
}): OcrProvider {
  return o.provider === "tesseract" ? createTesseractOcr(o.languages) : createMockOcr();
}
