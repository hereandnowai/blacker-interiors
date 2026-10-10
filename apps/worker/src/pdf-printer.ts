import { chromium, type Browser } from "playwright-core";

/**
 * Prints a page of HTML to PDF (ADR-0003). The page must carry everything it needs (fonts, styles and pictures as
 * data): the browser is given no network at all, so a render is the same wherever it runs and cannot be made to
 * fetch anything.
 */
export interface PdfPrinter {
  /** `footerHtml` is drawn at the foot of every page; `pageNumber` and `totalPages` spans in it are filled in. */
  print(html: string, o?: { footerHtml?: string }): Promise<Uint8Array>;
  /**
   * A picture made ready for a page: a JPEG as a `data:` URI, no longer than `maxSide` pixels along its longer
   * side, turned the way its camera said. A document with twenty full-page pictures would otherwise weigh what
   * they weigh together. Rejects when the bytes are not a picture the browser can read.
   */
  picture(bytes: Uint8Array, contentType: string, maxSide: number): Promise<string>;
  close(): Promise<void>;
}

// Runs in the page: draws the picture on a canvas of the wanted size and hands it back as a JPEG.
const SHRINK = `async ({ src, maxSide }) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  // A PNG may be see-through, a JPEG is not: what shows through is white paper.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.86);
}`;

/** How many pages a PDF has, from its page objects. Chromium writes them out plainly. */
export function countPdfPages(pdf: Uint8Array): number {
  const text = Buffer.from(pdf).toString("latin1");
  return (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

/**
 * Playwright's Chromium, started on first use and shared by the prints that follow: a fresh, offline context per
 * print, at most two prints at a time, a new browser after fifty prints, and no print longer than ninety seconds.
 */
export function createChromiumPrinter(
  o: { maxConcurrent?: number; restartAfter?: number; timeoutMs?: number } = {},
): PdfPrinter {
  const maxConcurrent = o.maxConcurrent ?? 2;
  const restartAfter = o.restartAfter ?? 50;
  const timeoutMs = o.timeoutMs ?? 90_000;
  let browser: Promise<Browser> | undefined;
  let printed = 0;
  let running = 0;
  const waiting: (() => void)[] = [];

  const acquire = async (): Promise<void> => {
    if (running >= maxConcurrent) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
  };
  const release = (): void => {
    running -= 1;
    waiting.shift()?.();
  };
  const closeBrowser = async (): Promise<void> => {
    const current = browser;
    browser = undefined;
    printed = 0;
    await (await current?.catch(() => undefined))?.close().catch(() => undefined);
  };

  const render = async (html: string, footerHtml: string | undefined): Promise<Uint8Array> => {
    browser ??= chromium.launch({ headless: true });
    const context = await (await browser).newContext({ offline: true });
    try {
      const page = await context.newPage();
      // Nothing is fetched: what is not already in the page as data does not exist.
      await page.route("**/*", (route) =>
        route.request().url().startsWith("data:") ? route.continue() : route.abort(),
      );
      await page.setContent(html, { waitUntil: "load", timeout: timeoutMs });
      // Runs in the page: wait until every embedded font is ready to draw with.
      await page.evaluate("document.fonts.ready.then(() => undefined)");
      return new Uint8Array(
        await page.pdf({
          printBackground: true,
          preferCSSPageSize: true,
          ...(footerHtml
            ? { displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: footerHtml }
            : {}),
        }),
      );
    } finally {
      await context.close().catch(() => undefined);
    }
  };

  const shrink = async (bytes: Uint8Array, contentType: string, maxSide: number): Promise<string> => {
    browser ??= chromium.launch({ headless: true });
    const context = await (await browser).newContext({ offline: true });
    try {
      const page = await context.newPage();
      await page.route("**/*", (route) =>
        route.request().url().startsWith("data:") ? route.continue() : route.abort(),
      );
      await page.setContent("<!doctype html><title>picture</title>", {
        waitUntil: "load",
        timeout: timeoutMs,
      });
      const src = `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
      const made: unknown = await page.evaluate(`(${SHRINK})(${JSON.stringify({ src, maxSide })})`);
      if (typeof made !== "string" || !made.startsWith("data:image/jpeg;base64,"))
        throw new Error("The picture could not be made ready");
      return made;
    } finally {
      await context.close().catch(() => undefined);
    }
  };

  /** One piece of work for the browser at a time slot: timed, counted, and a failed browser is not kept. */
  const guarded = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    await acquire();
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`${what} took longer than ${String(timeoutMs / 1000)} s`));
          }, timeoutMs);
        }),
      ]);
      printed += 1;
      if (printed >= restartAfter && running === 1) await closeBrowser();
      return result;
    } catch (err) {
      // A browser that failed or hung is not trusted with the next piece of work.
      await closeBrowser();
      throw err;
    } finally {
      clearTimeout(timer);
      release();
    }
  };

  return {
    print: (html, options = {}) => guarded("Printing", () => render(html, options.footerHtml)),
    picture: (bytes, contentType, maxSide) =>
      guarded("Making a picture ready", () => shrink(bytes, contentType, maxSide)),
    close: closeBrowser,
  };
}
