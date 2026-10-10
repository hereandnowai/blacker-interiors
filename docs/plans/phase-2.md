# Phase 2 plan: catalogue, estimation and the quote PDF

Status: written on 2026-10-10 with defaults, under the owner's standing instruction of 2026-10-09 ("build all the
remaining phases and do not stop"). Nothing here waits for approval; the questions in section 5 have a default each,
and an answer from the owner at any time changes the default.
Scope: PRD section 11 Phase 2 (M7 catalogue and rate card, M8 estimation and quotation) and the Phase 2 entry in
`PROMPTS.md`. Architecture: ADR-0004 (money, measurement and tax engine) and ADR-0003 (PDF rendering).

## 1. What you get at the end

A Blacker sales person can do this on a project:

1. Open "Quotes" on a project and start a quote: by hand, or from a template of rooms and items.
2. Add lines room by room. A measured line takes width and height (and depth for the record); the area and the amount
   work themselves out. Other lines are a count, a running length, a lump sum or a small formula.
3. Pick items from the firm's catalogue, which fills in the rate from the price list that is valid that day.
4. See the totals, the rounding, the amount in words and the payment schedule update as they type, and see warnings
   next to anything that looks wrong (an area that does not match its measurements, a line at zero, a serial number
   out of order, a term that contradicts a line, a margin that is too low).
5. Give a discount; above a set size it needs a manager's approval.
6. Send the quote for approval, issue it, and download a branded PDF. A changed quote becomes a new version, and the
   two versions can be compared line by line.

**Exit criteria** (PRD 11, 12.1 and `PROMPTS.md`):

1. `packages/calc` reproduces the reference quote exactly: the seven section totals, the grand total 18,03,362.50 and
   its rounded value 18,03,363, the Indian amount in words, and the 60/30/10 payment schedule.
2. The seeded Blacker quote raises every warning listed in PRD 12.1.
3. The same quote re-priced for the UAE workspace (dirhams, square metres, 5% VAT) computes correctly (section 5,
   P2-Q1 defines "correctly" with explicit numbers).
4. The quote PDF has the structure and quality of `reference/` (the Blacker estimate), carries the workspace's
   branding, and renders correctly in Arabic, right to left.
5. Pricing, tax, rounding, words, schedules and warnings come only from `packages/calc`, as pure functions, with no
   floating-point numbers and no AI. Coverage of `packages/calc` above 90%.
6. The usual: two workspaces with different currency, tax and units; every new table with row-level security and an
   isolation test; every change audited; English, Tamil and Arabic; accessibility checks; zero-cost audit; demo.

## 2. What is not in Phase 2

- Building a quote from a floor plan and design selections: Phase 3, when floor plans exist. Phase 2 builds by hand
  and from templates.
- "Convert to contract" and e-signature: Phase 4 (M9). Phase 2 ends at an accepted quote.
- Invoices and payments (M10): Phase 4. The payment schedule on a quote is a plan, not a bill.
- The client portal view of a quote: Phase 3 (M6). The PDF is what the client gets in Phase 2.
- Tax regimes other than India and the UAE are built in the engine but marked "beta" until fixtures exist (D7).
- No AI anywhere in this phase.

## 3. Slices

Each slice is database, API, screens and tests together, committed when its checks are green.

| # | Slice | What you see |
|---|---|---|
| S1 | **Engine: money, measures, lines, totals.** `packages/calc`, test-first: money in minor units for currencies with 0, 2 and 3 decimals; lengths in exact micrometres; areas in sq.ft or sq.m; the five line kinds; section subtotals; document total and rounding. Fixture `packages/calc/test/fixtures/blacker-216-4.ts`: the seven section totals and the grand total pair. | Nothing on screen yet; the fixture passes. |
| S2 | **Engine: discounts, tax, schedules, words.** Discounts per line, section and document; India GST (CGST and SGST, or IGST, by place of supply) and UAE VAT, tax-exclusive and tax-inclusive; the other regimes as beta; payment schedules by largest remainder; amount in words (Indian, international, Arabic) in `packages/i18n`. | The fixture's words and 60/30/10 pass. |
| S3 | **Engine: warnings, and the UAE fixture.** The six warning rules of M8 as pure functions; the full Blacker fixture raises exactly the PRD 12.1 warnings; the UAE re-pricing fixture. | Exit criteria 1 to 3 hold at engine level. |
| S4 | **Catalogue and rate card (M7).** `catalog_items` (modules, materials, finishes, hardware, accessories, services, appliances; pricing by area, running length, unit, lump sum or formula; tags), `price_lists` (currency, region, valid from and to), `price_list_items` (cost and sell), margin rules. Screens under Catalogue. Blacker's catalogue seeded from the reference quote. | Browse and edit the catalogue and price lists. |
| S5 | **Quotes: data and API.** `quotes`, `quote_versions`, `quote_sections`, `quote_lines`, numbering per workspace; every figure the API returns comes from the engine; the tax context comes from the workspace's tax profile and the client's place of supply. | A quote exists on a project (plain screens). |
| S6 | **Quote builder.** The editing screen: rooms, lines, catalogue picker, live totals and warnings, discounts with approval thresholds, payment schedule templates, terms templates by section, the materials table. Templates of rooms and items. | Build the reference quote by hand in minutes. |
| S7 | **Versions and approval.** A change to an issued quote makes a new version; compare two versions; send for approval, approve, issue, expire, accept or decline. | The quote's life from draft to accepted. |
| S8 | **Quote PDF.** `packages/pdf-templates` (React rendered to HTML), a worker job that prints with Playwright's Chromium, the workspace's logo and colours, fonts for Tamil and Arabic, right-to-left layout, stored in the object store with a checksum. | Download the PDF. |
| S9 | **Exit.** The seeded Blacker quote with all warnings; end-to-end tests for both workspaces; visual check of the PDF against the reference; zero-cost audit; demo script; docs. | Demo walkthrough. |

## 4. New dependencies (licences recorded in `docs/dependencies.md` before they are added)

`n2words` (MIT) for Arabic amount in words (the engine itself turned out to need no decimal library: see the
addendum to ADR-0004); Playwright's Chromium
(Apache-2.0 and BSD-3-Clause, already a development dependency) in the worker image for printing; `sharp`
(Apache-2.0, with libvips under LGPL-3.0-or-later, used unmodified) only if logos need resizing. The Noto fonts
(SIL OFL 1.1) are already listed. No new outside service: the PDF is made on our own machines.

## 5. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| P2-Q1 | The UAE re-pricing test (PRD 12.1) needs agreed numbers. Proposal: the same rooms and measurements; areas worked out in square metres from the same lengths (2 decimals); each rate converted from rupees per sq.ft to dirhams per sq.m at a rate fixed on the fixture (1 INR = 0.044 AED), rounded to the fils; 5% VAT added on top; no rounding of the total. The expected figures are computed independently of the engine and written into the fixture. | As proposed. Real UAE quotes use the UAE workspace's own price list; the conversion exists only to make the test exact. |
| P2-Q2 | Rounding of a Blacker quote's total. | To the whole rupee, half up, as on the reference (18,03,362.50 becomes 18,03,363), with the rounding shown as its own line. |
| P2-Q3 | GST on a Blacker quote. The reference shows the total before tax and says "GST 18% extra as applicable" in the terms. | The same: prices exclusive of tax, the total before tax, and a clearly labelled block underneath with CGST 9% and SGST 9% (or IGST 18% for a client in another state) and the total with tax. A workspace setting hides the block for firms that only want the sentence in the terms. |
| P2-Q4 | Who may give how much discount. | A sales executive up to 5%, a sales manager up to 15%, the owner any; above one's limit the quote waits for approval. Editable in settings. |
| P2-Q5 | When is a margin "low". | Below 15% on a line or 20% on the quote, when cost prices are known. Editable. |
| P2-Q6 | Quote numbers. | `Q-<year>-<number>`, counted per workspace, the prefix editable; a new version keeps the number and adds `-v2`. |
| P2-Q7 | How long a quote is valid. | 15 days, as on the reference; editable per quote. |
| P2-Q8 | Blacker's catalogue. | Seeded from the reference quote: the items with their rates (loft 950, wall unit 1,350, base and tall unit 1,650, wardrobe 1,500, false ceiling 165 per sq.ft, and so on), the plywood grades and hardware brands from its materials table. Cost prices are not known, so low-margin warnings stay silent until Blacker enters them. |
| P2-Q9 | Words that make a term contradict a line. | Granite, civil, electrical, plumbing, transport and unloading: a line that charges for one of these while the terms say it is extra or the customer's job raises a warning. Editable per workspace. |
| P2-Q10 | Payment schedule templates. | 60 / 30 / 10 with the reference's wording as Blacker's default; a workspace adds its own. |

## 6. What I need from you during the phase

- Blacker's logo file and brand colour (Q15), for the PDF header. A placeholder is used until then.
- Blacker's GSTIN, registered address and state (Q9, Q15), which a tax block on a quote must show. Placeholders
  until then, marked as such on the PDF.
- Cost prices, when Blacker wants margin warnings (P2-Q8).
- Deploys, as before.

## 7. Risks

- **The worker image grows by about 400 MB** with Chromium (ADR-0003). Node A has the room; the build takes longer.
- **Arabic amount in words** comes from a library and my Arabic is not a native speaker's: it needs the same review
  as the other Arabic wording (Q42) before a real UAE quote goes out.
- **GitHub Actions minutes** (see the Phase 1 audit): the engine slices are unit tests only and cheap; the PDF slice
  needs Chromium in CI, which is already there for the end-to-end tests.

## 8. Progress log

- 2026-10-10: plan written. Independent recomputation of the reference quote with exact decimals confirms the PRD
  figures (for example Kitchen 5,79,750 and Living 5,11,762.50). Starting S1.
- 2026-10-10, S1 engine core (done): `packages/calc` with exact decimals (`decimal.ts`), money in minor units for
  currencies with 0, 2 and 3 decimals, sharing by largest remainder and total rounding (`money.ts`), lengths in
  exact micrometres and areas in sq.ft or sq.m (`measure.ts`), the formula language (`formula.ts`) and the quote
  computation with its five line kinds (`quote.ts`). The fixture `test/fixtures/blacker-216-4.ts` is the reference
  estimate typed in as printed; the engine gives all seven section totals, 18,03,362.50 and 18,03,363. 33 tests,
  coverage 98% of lines and 94% of branches. No runtime dependency.
- 2026-10-10, S2 (done): discounts per line, section and quote (off before tax, shared over the lines by largest
  remainder so that tax is taken on what is charged); tax per rate over the whole document (`tax.ts`: GST as CGST
  and SGST or IGST by place of supply, UAE VAT, the other regimes marked beta, tax-exclusive and tax-inclusive);
  what is payable and its rounding; payment schedules that always add up (`schedule.ts`); amount in words in
  `@designos/i18n/words` (Indian and international English of our own, Arabic number words from `n2words`). The
  reference total reads "Eighteen lakh three thousand three hundred and sixty-three rupees only" and splits
  10,82,017.80 / 5,41,008.90 / 1,80,336.30.
- Decisions taken in S2:
  - A quote has two pairs of figures: the total as typed and its rounding (the pair the reference prints, before
    tax), and what is payable (with tax when tax is added on top) and its rounding. The payment schedule is on
    what is payable. For the reference, which carries no tax, the two pairs are the same.
  - Tax is totalled per rate over the document and rounded once, as on a tax invoice, not line by line.
  - Central and state tax are each half of the tax to the paisa; when the tax is an odd number of paise the extra
    one goes to the central half.
  - Arabic amounts choose the noun's form from the number (درهم واحد, درهمان, خمسة دراهم, خمسة عشر درهمًا). The
    number word itself is not yet made to agree with feminine nouns (روبية, هللة): part of the native review (Q42).
- 2026-10-10, S3 (done): the warnings as pure rules (`warnings.ts`): a stated quantity that is not what the
  measurements give, a line at zero, serial numbers missing, out of order or used twice, a charged line against a
  term that excludes the same work, a quote and a plan that name different references, and low margin where costs
  are known. The reference estimate with its printed terms raises exactly the PRD 12.1 warnings: two areas (4 x 2
  is 8, stated 15; 4 x 4 is 16, stated 8), the Hydraulic COT at zero, serial 6 missing, 12 before 10, three term
  conflicts (civil works, granite, transport) and 213/4 against 216/4. The UAE fixture (`UAE_216_4`) gives the
  figures worked out independently with a decimal script: 79,336.96 before tax, VAT 3,966.85, payable 83,303.81,
  split 49,982.29 / 24,991.14 / 8,330.38. 66 tests in the engine; coverage 99% of lines, 94% of branches.
- **Exit criteria 1, 2 (at engine level) and 3 hold.** Next: S4, the catalogue.
- Decisions taken in S3:
  - A warning never changes a figure and never blocks; it names the line it is about.
  - One term-conflict warning per line (the first term that excludes it), listing the words they share.
  - "Accessories will be charged extra" in the reference's terms is not treated as contradicting the accessories
    line: "accessories" is not among the default words (P2-Q9), because the PRD's expected warnings do not list it.
    A workspace can add it.
  - The quote's margin is taken over the lines whose cost is known only.
- 2026-10-10: CI green for S1 to S3 at `5425b64`.
- 2026-10-10, S4 catalogue and rate card (done in code): migration `0021_catalogue.sql` (`catalog_items`,
  `price_lists`, `price_list_items`, all with row-level security), `packages/config/src/catalogue.ts` (vocabulary and
  validation), `packages/db/src/catalogue.ts`, `CatalogController` (`/catalog/items`, `/catalog/price-lists`,
  `/catalog/price-lists/:id/prices`, `/catalog/rates`), new permissions `catalog.read` and `catalog.manage`; in the
  web app a Catalogue entry, the item list with search and filters, the item form, price lists and the page where
  rates and costs are typed. Blacker's starter catalogue (42 items, "Rate card 2026" with the 31 rates printed on
  the reference estimate) is in the seed; a new test user `estimator@blacker.example` in the development realm.
- Decisions taken in S4:
  - An item has no price of its own. Its rate is in a price list, which has one currency and a period; a quote takes
    the rate of the list that is in use, covers the quote's date and started most recently. So an old quote keeps
    its rate when a new rate card starts.
  - `catalog.read` (everyone except the site supervisor) shows items and selling rates; `catalog.manage` (the owner
    and the estimator) changes them and is the only way to see what an item costs the firm. The API leaves the cost
    out for everyone else; it is not merely hidden on the screen.
  - How an item is priced decides its unit, and whether it has a formula or a choice of measurements; the rules are
    checked on a new item and on the result of every change, in the API and again by the database.
  - An item that should no longer be offered is switched off, which keeps it on old quotes; deleting it removes it
    and its prices for good.
  - Tags are the words the quote warnings will look for (granite, civil, transport), so that a workspace's own
    catalogue feeds its own warnings.
  - Rates are stored in minor units per unit (a rupee rate of 950 is 95,000 paise), typed and shown in the list's
    currency.
- Known and left for later: on a phone the bottom bar now has up to seven entries for an owner; it will get a "More"
  entry when the next section is added.
- 2026-10-10: S4 is green: CI and the end-to-end run pass at `118ee4a`.
- 2026-10-10, S5 quotes data and API (done in code): migration `0022_quotes.sql` (`quotes`, `quote_versions`,
  `quote_sections`, `quote_lines`), `packages/config/src/quotes.ts` (the shape of a quote's content),
  `packages/db/src/quotes.ts`, `apps/api/src/quotes/quote-model.ts` (pure mapping between what is typed, what is
  stored and the engine) and `QuotesController` (`GET` and `POST /projects/:id/quotes`, `GET`, `PUT` and `DELETE
  /quotes/:id`); permissions `quotes.read`, `quotes.write`, `quotes.approve`, `quotes.delete`.
- Decisions taken in S5:
  - A quote is saved as a whole document, and every response carries every figure worked out by the engine from
    what is stored. The API never adds, multiplies or rounds money itself.
  - Measurements are typed in the workspace's unit with up to three decimals and stored in millimetres; the engine
    computes from exactly what is stored. Rates and amounts are typed in major units and stored in minor units;
    more decimals than the currency has are refused rather than rounded.
  - A quote is reached through its project: whoever may see the project and has `quotes.read` sees its quotes.
    Sales and the estimator write; the owner and the sales manager approve and delete.
  - A new quote takes the workspace's currency, units and tax profile, today's date on the workspace's clock,
    15 days of validity (P2-Q7) and, in India, rounding to the rupee (P2-Q2). Its number is `Q-<year>-<number>`
    (P2-Q6) from a counter that is locked while it is read, so two quotes never share a number.
  - The tax context is fixed when the quote starts; only the place of supply follows what is typed (the firm's own
    state unless another is given: CGST and SGST, or IGST).
  - Warnings use the default words plus the tags of the workspace's catalogue. Low-margin warnings need costs, so
    they are given only to those who may see costs (`catalog.manage` or `quotes.approve`); the warning count kept
    for lists leaves them out so that it is the same for everyone.
  - A line picked from the catalogue remembers the item and what one unit cost on the quote's date; deleting the
    item later leaves the line as it is.
  - Live totals while typing (S6) will use the same engine in the browser; there is no "preview" endpoint.
- 2026-10-10: the S5 push (`d8c823b`) failed CI in the lint step only: the second pass, `eslint .` over the whole
  repository in one process, ran out of memory (2 GB). Every package already lints itself, so the root pass now
  covers only the files outside `apps/` and `packages/`. Nothing in S5 itself was red.
- 2026-10-10, S6 quote builder (done in code):
  - A Quotes card on the project page ("Start a quote", each quote with its status, what is payable and how many
    things there are to check) and the quote page `/t/<slug>/quotes/<id>`.
  - While the version is a draft, whoever may change quotes gets the builder (`quote-editor.tsx`): the heading
    (title, references, dates, place of supply in India, rounding, discount, notes), rooms with lines of the five
    kinds, line and section discounts, tax code, moving and removing lines and rooms, the payment schedule with a
    "60 / 30 / 10" button, materials and terms. Everyone else, and later versions, get the document
    (`quote-document.tsx`); a draft can be read as a document too ("View as a document").
  - "Add from the catalogue" searches the catalogue by name and adds the item as a line with its unit, its way of
    measuring, its tax code and what it sells for on the quote's date (`searchCatalogue`, which reads
    `GET /catalog/items` and `GET /catalog/rates`). An item without a rate on that day is added without one.
  - Totals, tax, milestones and the things to check follow every keystroke: `apps/web/src/lib/quote-calc.ts` turns
    the draft into the engine's input exactly as the API does (measurements to millimetres first) and runs
    `@designos/calc` in the browser. For that the quote response now also carries the tax context, the quantity
    precision and the extra warning words. A line that cannot be worked out is named ("Bedroom, line 1: A line
    has no rate") and the totals wait for it.
  - Saving sends the whole quote (`PUT /quotes/:id`); the server works it out again and its figures are the ones
    kept and shown in the document. A refused save says which line. Leaving the page with unsaved changes asks
    first.
  - `@designos/i18n` gained two small entry points, `/money` and `/locales`, so that the browser formats money
    without carrying every translation.
- Decisions taken in S6:
  - The preview never shows margins: costs do not go to the browser. Low-margin warnings appear after saving, for
    those who may see costs.
  - Changing a line's type empties the fields the new type has no use for, so nothing stale is saved.
  - The catalogue picker shows 20 items at a time and narrows as you type, rather than loading the catalogue.
  - Rooms are not dragged; "Move up" and "Move down" work with a keyboard and a screen reader. Drag and drop can
    come later without changing what is stored.
- Known and left for later: the builder does not yet offer "Save as a new version" or approval (S7), and there is
  no PDF yet (S8). The builder is one long page; a room cannot be collapsed yet.
- Still owed from the S6 row of the table, to be built after S7 as "S6b": starting a quote from a template of
  rooms and items, terms templates by section, and a workspace's own payment schedule templates (today there is
  the one "60 / 30 / 10" button, P2-Q10). Discount approval thresholds are part of S7.
- 2026-10-10, S7 plan (versions and approval). Defaults, each one easy to change later:
  - The life of a version: draft, then issued; with a stop at "waiting for approval" and "approved" when the
    discount is above what the person may give. An issued version ends as accepted, declined, expired or replaced.
  - Discount limits (P2-Q4) are checked against all discounts of the quote together, as a percentage of the total
    before discounts: 5% for anyone who writes quotes, 15% for anyone who may approve, no limit for the owner.
    Above one's limit "Issue" is refused and "Send for approval" is offered. An approver can only approve up to
    their own limit. Kept in the setting `quotes.discount_limits`.
  - "Send back" returns a waiting or approved version to draft with a note; the approval is then lost, because the
    figures may change.
  - Only a draft can be changed. "New version" copies the newest version (issued, declined or expired) into a new
    draft with today's date. The older issued version stays valid until the new one is issued, and is then marked
    replaced. An accepted quote gets no new version: a change after acceptance is a change order (M9).
  - A draft version after the first can be discarded; the quote then shows the version before it again.
  - Issuing needs at least one line. A missing date becomes today and a missing validity 15 days (P2-Q7).
  - Expiry: a worker job marks an issued version expired the day after its "valid until" date, on the workspace's
    calendar, and writes an audit event.
  - Comparing versions: rooms and lines carry a hidden key that survives saving and copying, so a renamed or
    re-priced line shows as changed, not as removed and added. A line moved to another room shows as removed
    there and added here.
  - Who is told: approvers when a quote waits for them, and the person who asked when it is approved or sent back
    (in-app, e-mail and push by the person's own choices, like the other notifications).
  - Not in S7: the exchange rate "stored on the quote at issue" (PRD 3) matters only when a quote is in a currency
    other than the workspace's, which quotes cannot be yet; "convert to contract" belongs to M9.
- 2026-10-10: S6 is green: CI and the end-to-end run pass at `7995e68`.
- 2026-10-10, S7 part 1 (done in code): versions, approval and comparison.
  - Migration `0023_quote_lifecycle.sql`: who moved a version along and when, and a key on every room and line
    that survives saving and copying.
  - Rules in `packages/config/src/quotes.ts` (`QUOTE_TRANSITIONS`, discount limits); storage in
    `packages/db/src/quotes.ts` (move, copy, discard, expire); API in `QuotesController`: `POST /quotes/:id/submit`,
    `/approve`, `/return`, `/issue`, `/accept`, `/decline`, `POST /quotes/:id/versions`,
    `DELETE /quotes/:id/versions/:no`, `GET /quotes/:id/compare?from=&to=`. A quote's response now lists its
    versions, the steps the person may take now, the approval check and who did what.
  - A step names the version it is for, so a page that is out of date cannot move a newer version; two people
    cannot both take the same step.
  - Worker job `quote-expiry` (every 15 minutes) with an audit event per expired quote.
  - Screens: "Next steps" with a question before each step, the approval notice, the history, the list of
    versions, and the comparison page. In the builder the steps wait until changes are saved.
- 2026-10-10, S7 parts 2 and 3 (done in code):
  - Who is told: everyone who may approve quotes hears when one waits for approval (except the person asking), and
    the person who asked hears what was decided, with the note. In the app, and by e-mail and push by each
    person's own choices, like the other notifications; a notification opens the quote. Migration
    `0024_quote_notifications.sql` (two new kinds). Removing a quote removes what was said about it.
  - Settings, "Quotes" (for whoever looks after the workspace's settings): the prefix of quote numbers, the days
    a new quote is valid, the two discount limits and the two margin limits. `GET` and `PUT /quote-settings`;
    the approvers' limit cannot be set below the writers'. Changes are audited and apply from then on.
- Found while testing S7: the seeded `sales@blacker.example` is a sales manager (limit 15%, may approve). The
  end-to-end approval story therefore uses the estimator as author (5%) and the sales manager as approver.
- Decisions taken in S7 beyond the plan above:
  - A step asked for names its version and is refused with a reason the screen can show: wrong state, approval
    needed, approval not needed, discount above the approver's limit, no lines, validity already passed.
  - An approver whose own limit does not cover the discount can still send the quote back, but not approve it.
  - The author can take a waiting quote back to draft; nobody is notified about their own step.
  - A quote that is not issued in time keeps its dates: issuing one whose validity has already passed is refused
    until the dates are changed, instead of silently moving them.
- 2026-10-10: the S7 push (`f73dcf8`) came back red in two places, neither in S7's own logic:
  - CI `images`: the smoke script checked the worker's log with `docker logs | grep -q` under `pipefail`; with one
    more job logging at start, `grep` left while the log was still being written and the check failed although
    the worker had started. The script now looks inside captured text.
  - End-to-end: after moving between pages inside the app, the language switcher returned to the page that was
    first loaded (its return address was worked out in a layout, which is not rendered again). On the comparison
    page that lost the query and showed "not found". The switcher now uses the browser's own address. This bug
    predates Phase 2; the comparison page is the first place a test noticed it.
  - Also seen once and passed on retry: an accessibility scan ran before the page's title had arrived. The scan
    now waits for the title.
- 2026-10-10, S6b quote templates (done in code):
  - A draft can now be saved before it is finished (ADR-0004 addendum): an unfinished line counts for nothing, is
    listed first under "To check" with what it lacks, and keeps the quote from being sent for approval or issued.
  - `quote_templates` (migration `0025`): a named document of rooms with items, a payment schedule, terms under
    headings and a materials table. Made from a quote ("Save as a template": rates and counts are kept, the
    measurements and areas of that home are not), used when starting a quote on a project ("Start from") or inside
    the builder ("Add from a template": rooms are added; schedule, terms and materials only where the quote has
    none). A line picked from the catalogue takes the rate of the day the template is used.
  - Permission `quotes.templates.manage` (owner, sales manager, estimator); everyone who reads quotes sees and
    uses templates. Page: Catalogue, "Quote templates" (rename, remove).
  - Blacker starts with one template, "Apartment interiors (3 BHK)", made from the reference estimate: 7 rooms,
    48 lines, 60 / 30 / 10, the terms under their nine printed headings, the eight rows of materials
    (`packages/db/src/seed-reference.ts`). This covers P2-Q10 (payment schedule templates) and "terms templates
    by section" for now: schedule and terms travel inside a template; there is no separate library of them.
  - An API test types the reference estimate's measurements into a quote started from the template and gets the
    printed totals (18,03,362.50, rounded 18,03,363) and exactly the warnings of PRD 12.1.
- 2026-10-10, S8 plan (quote PDF, ADR-0003). In four parts, each with its tests:
  - S8a `packages/pdf-templates`: the quote as a React component rendered to one self-contained HTML page
    (`renderToStaticMarkup`), laid out like the reference: letterhead band, "To", date, subject, the table
    (serial, description, W, H, D, area, unit, rate, amount, section total), totals with rounding and the tax
    block (P2-Q3), amount in words, material details, terms under their headings, signature, footer band. Fonts
    are Noto Sans with Tamil, Arabic and Devanagari, embedded in the page; `lang` and `dir` follow the language.
    Snapshot tests in English and Arabic.
  - S8b `packages/integrations/storage`: the object store behind one interface, with SeaweedFS (S3) and an
    in-memory mock.
  - S8c: table `quote_documents`; `POST /quotes/:id/pdf` asks for the PDF of a version in a language, the worker
    prints it with Playwright's Chromium and stores it with its SHA-256; the same input twice gives the stored
    file; `GET` gives the state and the file. The worker image gets Chromium.
  - S8d: "Download PDF" on the quote page; a "Letterhead" settings screen (logo, two colours, address, phone,
    e-mail, website, who signs).
- S8 defaults, to confirm:
  - A4 portrait. A draft or waiting version is printed with "Draft" across it; an issued one is clean.
  - The PDF is in the language asked for (the reader's own by default); what people typed stays as typed.
  - Blacker's letterhead is seeded from its reference estimate (address, phone, e-mail, website, "K. Kulasekaran,
    Proprietor", a beige band and a brown footer read off the page). The logo itself is not in the repository:
    until Blacker uploads one, the name is set in type. Colours are part of Q15.
  - A logo is PNG, JPEG or WebP up to 500 KB, recognised by its first bytes whatever it is called; SVG is refused
    (it can carry scripts). It is stored as it is: a picture of these kinds cannot run anything in a PDF, so the
    image library that was pencilled in for re-encoding (`sharp`, a native dependency) is not needed yet.
- 2026-10-10: the push with the fixes and S6b (`2d2a0b4`): CI green in every job, including the infrastructure
  proofs and the image smoke check. End-to-end: 40 passed, 1 failed, 1 did not run. The failure is in the test,
  not the product: at the very end of the versions scenario the link "Version 1" was looked up by a name that
  "Compare with version 1" also matches. Fixed locally (`test(e2e): name the version link exactly`); it goes up
  with the next push, which is when the last test of that file (quote settings) runs for the first time.
- 2026-10-10, S8 quote PDF (done in code):
  - `packages/pdf-templates`: the quote as one self-contained HTML page (React, `renderToStaticMarkup`), laid out
    like the reference estimate, with Noto Sans and its Tamil, Arabic and Devanagari companions embedded. Printed
    samples of the reference estimate were checked by eye in English and Arabic: 4 pages, under 70 KB.
  - `packages/integrations/storage`: the object store behind one interface (SeaweedFS over S3 with `aws4fetch`,
    and memory for tests); the bucket is made on first use.
  - `quote_documents` (migration `0026`), `POST /quotes/:id/pdf`, `GET /quotes/:id/pdf/:documentId` and `.../file`.
    The API puts together what is printed (figures from the engine, the letterhead, who it is for) and keeps it
    with the row; the worker job `quote-pdf` prints it with Playwright's Chromium (offline, at most two at a
    time, 90 seconds at most), stores the file and records its SHA-256, size and pages. The same quote,
    letterhead and language asked for again is the same file. A download is checked against the recorded
    checksum; a file that is missing or not what was stored is forgotten and made again.
  - Letterhead: `GET` and `PUT /letterhead`, `PUT`, `GET` and `DELETE /letterhead/logo`; kept in the workspace's
    settings, the logo in the object store. Screens: "Download PDF" on the quote page (language of the PDF can be
    chosen), and Settings, "Letterhead".
  - The worker image now carries Chromium's headless shell (about 300 MB more) and gets 1 GB of memory. The image
    smoke check prints a PDF inside the image on a read-only file system, in English and Arabic
    (`apps/worker/src/pdf-selftest.ts`).
- Decisions taken in S8:
  - The table's last row shows the total before tax and its rounded value, as on the reference; tax and what is
    payable follow in their own block (P2-Q3).
  - Text that people typed keeps its own direction inside a right-to-left page, so an English term reads
    correctly in an Arabic PDF.
  - The amount in words follows the language of the PDF.
  - A draft can be printed too (with "Draft" across it), even while lines are unfinished.
  - Blacker's seeded letterhead has the address, phone, signatory and the two colours from the reference. Its
    e-mail address and website are left for Blacker to type in: the hostname guard rightly refuses a hostname
    written into the code.
- Found while building S8:
  - Outside the test runner the template was compiled with the wrong JSX mode and failed ("React is not
    defined"): the worker starts under `tsx`, which takes its settings from the directory it starts in. The mode
    is now pinned in the template file, and the self-test runs the real start-up path.
  - The check of the API description caught that the adapter refused the one-letter bucket name the dummy
    settings use; the API would not have started in the image smoke check.
  - A newer PDF request that was still waiting was deleted when an older print finished; only documents asked
    for earlier are removed now.
- For the owner, before real client files are stored: SeaweedFS's S3 endpoint has no access keys set up, so
  anything on the private Docker network can read and write the bucket. It is not reachable from outside. Setting
  identities on it is a change to the data stack on Node A (a restart of SeaweedFS), which is yours to run.
- 2026-10-10, S9 exit (done in code; see the next entry for the runs):
  - The seed gives Blacker its reference estimate as a draft quote on a sample project (a made-up client; the
    estimate's real recipient is not copied into seed data). The three totals kept with it are checked against the
    engine by an API test.
  - End-to-end `phase2-exit.spec.ts`: the reference quote shows its seven room totals, 18,03,362.50, 21,27,968
    with tax, the 60 / 30 / 10 amounts and exactly the nine warnings of PRD 12.1; the UAE workspace quotes in
    dirhams and square metres with 5% VAT, reads right to left and downloads its PDF in Arabic.
  - `docs/audits/phase-2-zero-cost-audit.md`, `docs/demo/phase-2-demo.md`, `docs/runbooks/quote-pdf.md`, ADR-0003
    and ADR-0004 addenda.
- Exit criteria (section 1), as they stand:
  1. Engine reproduces the reference quote exactly: yes (`packages/calc/test/fixtures/blacker-216-4.ts`; also
     through the API and on screen).
  2. The seeded Blacker quote raises every warning of PRD 12.1: yes, and no other.
  3. The UAE re-pricing computes correctly: yes at engine level with independently computed figures (P2-Q1, to
     confirm); a UAE quote is built and printed end to end.
  4. PDF has the structure and quality of the reference, carries the workspace's branding, and renders correctly
     in Arabic: structure and Arabic yes (compared by eye, samples printed); branding yes except that Blacker's
     logo file is not in the repository, so the name is set in type until it is uploaded.
  5. Pricing only from `packages/calc`, pure, no floats, no AI, coverage above 90%: yes (99% lines).
  6. Two workspaces, row-level security with an isolation test for every new table, audits, three languages,
     accessibility checks, zero-cost audit, demo: yes. Tamil and Arabic are machine-drafted (Q42).
- Not built in Phase 2, and where it went: "build from floor plan and design selections" needs Phase 3; "convert to
  contract" is M9; the exchange rate stored at issue waits until a quote can be in a currency other than the
  workspace's; separate libraries of terms and of payment schedules (they travel inside quote templates for now).
- 2026-10-10: the S8 push (`4733602`): CI green except `integration`; end-to-end 41 passed, 2 failed, 1 did not
  run. One cause, found by the real-store test added for exactly this: SeaweedFS answered 403 to the app's signed
  requests, so no PDF was stored. The store ran without keys, and the app signed with keys the store did not know.
  The data stack now starts SeaweedFS with the app's keys (which also closes the gap noted above: requests without
  them are refused), storage errors carry the store's own words, and a test checks that unknown keys are refused.
  The second end-to-end failure followed from the first: after a failed test the runner starts afresh and had
  forgotten the administrator's one-time-code secret; the helper now keeps it in a temporary file for the run.
  Everything else in that push passed in CI, including the worker's own PDF tests with a real browser and the
  image check that prints a PDF inside the worker image on a read-only file system.
- One thing the plan promised that the quote PDF does not do: section 6 said the tax block would show Blacker's
  GSTIN, marked as a placeholder until it is known. A quote is not a tax invoice, and printing a made-up number
  on a document that goes to a client seemed worse than printing none, so the quote PDF shows no GSTIN. The
  GSTIN belongs on tax invoices (Phase 4), where it is required and comes from the workspace's settings.

