# Phase 2 demo script

About 25 minutes. Everything runs on a laptop with `bash infra/scripts/dev-stack.sh` and
`bash infra/scripts/dev-run.sh` (the worker starts too, and prints the PDFs), or on the live site once the newest
version is deployed. Sign in as the Blacker sales manager (`sales@blacker.example`) unless a step says otherwise.
Nothing in this phase calls an outside service, and no AI is involved anywhere in it.

## 1. The catalogue and the rate card (3 min)

1. **Catalogue.** Open Catalogue: the items of Blacker's reference estimate (loft, wall unit, base unit, wardrobe,
   false ceiling and so on), each priced by area, running length, unit, lump sum or formula. Search "granite";
   filter by a category.
2. **Rate card.** Price lists, "Rate card 2026": what each item sells for from 1 January 2026. Sign in as the
   estimator (`estimator@blacker.example`) to show that only the estimator sees and edits costs.

## 2. The reference estimate, as a quote (5 min)

1. Projects, "Sample apartment (reference estimate 216/4)", then the quote `Q-2026-0001`. It is Blacker's own
   estimate of 1.10.2026, typed in line by line.
2. **The figures.** The seven room totals and the total before tax, 18,03,362.50, are the printed ones; with GST
   at 9% + 9% the amount payable is 21,27,968, split 60 / 30 / 10.
3. **Things to check.** The nine warnings at the top are found by plain rules: two areas that do not match their
   measurements (the balcony seat says 15 where 4 x 2 gives 8), a line at zero, a missing serial number and one out
   of order, three lines that charge for work the terms call extra (civil works, granite, transport), and the
   quote's reference 216/4 against the floor plan's 213/4. Change the balcony's stated quantity to 8: the warning
   goes and the totals follow at once. Do not save.
4. "View as a document": the same quote as a client would read it, with the amount in words.

## 3. Building a quote (6 min)

1. On any project, Quotes: "Start from" the template "Apartment interiors (3 BHK)" and "Start a quote". The rooms
   and items are there with their rates; each measured line waits for its measurements and says so under "To check".
2. Type a width and a height on a few lines: area, amount, room subtotal, tax and the payment schedule follow every
   keystroke. Type a different "stated quantity" to show the area warning.
3. "Add from the catalogue": search, add an item with today's rate. "Add a line" by hand: a count, a lump sum, a
   formula.
4. Give a line discount, a room discount and a discount on the whole quote.
5. **Save half-way.** The quote saves although lines are unfinished; it cannot be issued until they are finished.
6. "Save as a template" (bottom of the page): the rooms and items are kept under a name, without this home's
   measurements. Catalogue, "Quote templates": rename it, remove it.

## 4. Approval, issue, versions (6 min)

Remove the unfinished rooms first so that the quote is complete.

1. As the **estimator** (who may give 5% alone; put them on the project's team first): give 10% on the quote. The
   builder says it will need approval, and "Issue" is replaced by "Send for approval". Send it.
2. As the **sales manager** (15%): the bell shows "A quote is waiting for your approval"; it opens the quote.
   Approve with a note. (Try 20% on another quote: the manager can only send it back; the owner can approve it.)
3. As the estimator: a notification says it was approved. "Issue the quote". It can no longer be changed.
4. "Start a new version": a draft copy. Change a rate, remove the discount, save. "Compare with version 1" shows
   what changed line by line and in the totals. Issue version 2: version 1 is marked as replaced.
5. "Mark as accepted" with a note. The history lists who did what and when. A quote that is not answered expires
   by itself the day after its "valid until" date.
6. Settings, "Quotes" (as the owner, `admin@blacker.example`): the number prefix, the days of validity, the two
   discount limits and the margin limits.

## 5. The PDF (3 min)

1. On any quote, "Download PDF". A few seconds later the file arrives: letterhead band, "To", the table with W, H
   and D, room totals, the tax block, the amount in words, materials, terms under their headings, the signature and
   the footer band, with page numbers. A version that is not issued says "Draft" across the page.
2. Choose Arabic or Tamil as the language of the PDF and download again: the labels change, the page reads right to
   left in Arabic, and what people typed stays as typed.
3. Settings, "Letterhead" (as the owner): upload a logo (PNG, JPEG or WebP), set the two colours, the address and
   who signs. Download the PDF again: it carries the new letterhead.

## 6. Another country (2 min)

Sign in as `sales@test-interiors.example` (the UAE workspace, which opens in Arabic). Start a quote on a project:
measurements are in metres, areas in square metres, money in dirhams, with 5% VAT instead of GST and no rounding to
a whole unit. The same engine, another tax profile.

## What to say about cost

Pricing is our own code with no dependency; PDFs are printed by a browser inside our own worker with fonts under
the Open Font License; files stay in our own object store. Phase 2 added no service and no recurring cost
(`docs/audits/phase-2-zero-cost-audit.md`).
