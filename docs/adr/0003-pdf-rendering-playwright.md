# ADR-0003: PDF rendering: Playwright in the worker

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** Quotes, invoices, contracts and 25-page design decks (reference: 4:3 landscape, full-bleed images, 8.4 MB) must render with tenant branding, four scripts including Arabic RTL and Tamil, within 60 s for 30 pages, with no paid service.

**Decision.**
- Templates are React server components in `packages/pdf-templates`, rendered to a static HTML string with `renderToStaticMarkup` inside the worker, then printed by Playwright's bundled Chromium (`page.setContent`, `page.pdf`, `preferCSSPageSize: true`). Network is blocked by `page.route` except the internal SeaweedFS S3 endpoint and `data:` URIs, so renders are deterministic and offline.
- Page sizes come from the template: documents default to A4 portrait (tenant can pick Letter); decks default to 4:3 landscape (338.67 mm x 254 mm, matching the reference) with 16:9 as an option.
- Fonts are self-hosted in the package: Noto Sans, Noto Sans Tamil, Noto Sans Devanagari, Noto Naskh Arabic / Noto Sans Arabic, plus one brand display font per tenant uploaded as a file (OFL or tenant-licensed). `lang` and `dir` are set per document; number formatting goes through `packages/i18n`.
- Running headers/footers (logo, page x of y, document number) use Playwright `headerTemplate`/`footerTemplate`; cover and full-bleed deck pages set zero margins per `@page` rule.
- Images are pre-processed with `sharp`: resized to a maximum of 2000 px on the long edge for decks, JPEG quality 82, embedded as `data:` URIs or fetched from the internal S3 endpoint; this is what keeps a 30-page deck under 60 s and under about 10 MB.
- A worker process keeps one Chromium instance, opens a fresh context per job, concurrency 2 per worker, 90 s hard timeout, browser restart after 50 jobs or on memory pressure. Output is written to SeaweedFS under `tenants/<id>/documents/<docId>/<version>.pdf` with SHA-256 recorded on `DeckVersion`/`QuoteVersion`; regeneration of identical inputs returns the stored file.
- Testing: HTML snapshot tests for every template in en and ar, text-extraction assertions on the rendered PDF (totals, words, page count), and a visual regression screenshot of the quote page compared against a committed baseline.

**Consequences.** One rendering stack for screen preview and PDF (the same components render the on-screen preview in the portal). Chromium adds about 400 MB to the worker image. Accessibility tags in PDFs are limited; acceptable for v1.

**Alternatives.** wkhtmltopdf (unmaintained, no modern CSS); Gotenberg (same Chromium, extra service to run); `@react-pdf/renderer` (its own layout engine, weak RTL/complex-script shaping); LibreOffice headless (poor fidelity for branded layouts); Typst (good, but a second template language).

**Verification.** Phase 2 exit: quote PDF matches the reference structure; Phase 3: deck comparable to the reference; timing test for a 30-page fixture deck.

**Addendum (2026-10-10, Phase 2 S8).** Built as decided, with these differences, each for a stated reason:
- The document's input is put together by the API (which has the engine) and kept with the document row; the worker
  only lays it out and prints it. So the worker needs no pricing code, a retry prints exactly the same thing, and
  the input's hash says whether a PDF asked for again is still the same PDF.
- Fonts come from the `@fontsource` packages and are embedded in each page as data, instead of font files kept in
  the package. Nothing binary is committed, and a render needs no network and no system fonts.
- The printer is `playwright-core` with Chromium's headless shell only, started with the first PDF. The browser
  context is offline and every request that is not `data:` is aborted.
- Page numbers use `footerTemplate`; the letterhead is part of the page itself (first page top, last page bottom),
  as on the reference estimate.
- `sharp` is not used yet: quotes carry one logo, which is checked by its first bytes and embedded as it is. It
  will be needed for decks (Phase 3).
- Testing: snapshot tests of the HTML in English and Arabic, and text read back out of real printed PDFs (totals,
  words, page numbers, Arabic letters). The pixel comparison against a committed baseline was not added: text is
  drawn differently on macOS and Linux, so the baseline would only hold on one of them. The reference estimate was
  printed and compared with `reference/` by eye instead, in English and Arabic.
- The template file pins its JSX mode in its first lines, because the worker runs under `tsx`, which takes its
  compiler settings from the directory it starts in rather than from the package the file is in.

**Addendum (2026-10-10, Phase 4 S3).** Contracts are printed through the same printer. Documents other than quotes
share one table, `app.documents` (`kind`, `entity_id`), one job, `document-pdf`, and one set of steps in the worker
(`printStored`), so that invoices need no third copy; `app.quote_documents` stays as it is. The letterhead and the
page's styles moved to `packages/pdf-templates/src/letterhead.tsx` and are shared by the quote and the contract;
the quote's page did not change (its snapshot is the proof). The API queues a print job inside the transaction that
writes the row, so the worker looks again when the row is not there yet (`onceCommitted`).

