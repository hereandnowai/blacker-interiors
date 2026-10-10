import { chromium, type Browser } from "playwright-core";

/**
 * Prints a page of HTML to PDF (ADR-0003). The page must carry everything it needs (fonts, styles and pictures as
 * data): the browser is given no network at all, so a render is the same wherever it runs and cannot be made to
 * fetch anything.
 */
export interface PdfPrinter {
  /** `footerHtml` is drawn at the foot of every page; `pageNumber` and `totalPages` spans in it are filled in. */
  print(html: string, o?: { footerHtml?: string }): Promise<Uint8Array>;
  close(): Promise<void>;
}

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

  return {
    async print(html, options = {}) {
      await acquire();
      let timer: NodeJS.Timeout | undefined;
      try {
        const result = await Promise.race([
          render(html, options.footerHtml),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Printing took longer than ${String(timeoutMs / 1000)} s`));
            }, timeoutMs);
          }),
        ]);
        printed += 1;
        if (printed >= restartAfter && running === 1) await closeBrowser();
        return result;
      } catch (err) {
        // A browser that failed or hung is not trusted with the next print.
        await closeBrowser();
        throw err;
      } finally {
        clearTimeout(timer);
        release();
      }
    },
    close: closeBrowser,
  };
}
