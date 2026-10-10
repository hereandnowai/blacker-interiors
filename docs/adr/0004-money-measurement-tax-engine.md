# ADR-0004: Money, measurement and tax engine (`packages/calc`)

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** The engine must reproduce the Blacker estimate exactly and re-price it for a UAE tenant in AED, sq.m, 5% VAT, handle 0/2/3-decimal currencies, India GST splits, tax inclusive/exclusive pricing, rounding policies, amount in words in three systems, and payment schedules. No floats (CLAUDE.md).

**Decision.**
- `packages/calc` is a pure, dependency-light TypeScript package: no I/O, no Date.now, deterministic. Only dependency: a decimal library (`decimal.js`, MIT) used internally for intermediate arithmetic; all public inputs and outputs are integers or decimal strings.
- `Money = { minor: bigint; currency: string }` with currency exponent from an internal ISO 4217 table (JPY 0, KWD/BHD/OMR 3). Arithmetic helpers: add, multiply by decimal, allocate (largest-remainder split for payment schedules and tax apportionment), round with policy.
- Lengths are stored as millimetres with 3 decimals (Postgres `numeric(14,3)`; in TypeScript a `bigint` of micrometres; approved Q10, never float). Conversions are exact: ft = 304 800 µm, in = 25 400 µm. Areas are computed in the quote's display unit from the converted dimensions using decimal arithmetic and rounded to the tenant's area precision (default 2 dp), reproducing 71.5, 42.75, 157.5 from the reference. Volumes/running length follow the same rule.
- Quote line kinds: `measured` (W, H, D; area formula default `W*H`, override marker e.g. `W*D`, `W*H*D`, `count`), `count`, `running_length`, `lump_sum`, `formula` (a tiny sandboxed expression grammar over W/H/D/qty/rate, no eval). Line amount = quantity x rate, rounded per `lineRounding` (default: keep currency precision, so 57,712.50 stays). Section subtotal = sum of lines. Document rounding policy applied once at the end (`roundTotalTo: 'unit' | 'none' | 'tenMinor' ...`, half-up by default) producing the 18,03,362.50 to 18,03,363 pair; the rounding difference is itself a visible line.
- Discounts: per line, per section, per document; percentage or absolute; applied before tax; approval threshold is metadata the API enforces, calc only reports `discountPct`.
- Tax: `TaxProfile` (tenant) + `TaxContext` (supplier state/country, place of supply, registration status, inclusive/exclusive) + per-line tax code (HSN/SAC or VAT category). Rule modules: `in-gst` (rate by code, CGST+SGST when supplier state = place of supply else IGST, rounding of invoice total to the rupee per CGST s.170 as an option), `ae-vat`, `sa-vat`, `gb-vat`, `eu-vat` (destination table entered by tenant, reverse charge flag), `us-sales-tax` (tenant-entered rate per jurisdiction). Inclusive pricing back-calculates net by `gross x 100 / (100 + rate)` with largest-remainder correction so the totals tie. Tax breakdown returned per rate per component.
- FX: a quote stores `fxRate` as a decimal string with its source and timestamp; conversions are display-only and never re-round stored amounts.
- Amount in words: own implementation in `packages/i18n` for `en-IN` (lakh/crore), `en` (million/billion), `ar` (via `n2words`, MIT, verified by a native reviewer), `ta`/`hi` (via `n2words` where supported, else English fallback).
- Validation warnings engine (PRD M8) lives in calc as pure rules over the quote model: area mismatch (`W*H` vs stated), zero amounts, serial gaps/order, term-vs-item conflicts (keyword map per tenant: granite, civil, transport, electrical, plumbing), plan/quote reference mismatch (from FloorPlan metadata), low margin (cost vs sell).
- Payment schedules: percentages with largest-remainder allocation; last milestone absorbs the remainder; milestone links are ids only.

**Consequences.** Every number shown in the UI comes from calc output, so UI and PDF cannot disagree. Tax regimes outside IN/AE are shipped as beta until fixtures exist (disagreement #5).

**Alternatives.** `dinero.js` (fine but bigint-less v2 churn); float with rounding (rejected by CLAUDE.md); external tax API (paid).

**Verification.** `packages/calc/test/fixtures/blacker-216-4.ts` reproducing every section total, the grand total pair, the words, 60/30/10 and all seven PRD 12.1 warnings; the AED/sq.m/5% VAT re-pricing case (expected values to be agreed: see Q-calc below); property tests for allocation (sum of parts equals whole) and rounding; 90% coverage gate.

Open point for Phase 2 (not blocking now): for the UAE re-pricing fixture, define whether the rate is converted (INR/sq.ft to AED/sq.m at a stated FX rate, then rounded to fils) or re-entered from an AED price list. I will propose a converted-rate fixture with explicit expected numbers in the Phase 2 plan.

**Addendum (2026-10-10, Phase 2 S1).** The engine needs no decimal library. Its intermediate arithmetic is exact with
whole numbers alone: `packages/calc/src/decimal.ts` holds a value as a bigint of 10^-scale units (sums and products
are exact; division and rounding name their precision and rule), and formula lines are worked out with exact
fractions. So `decimal.js` is not added, and `packages/calc` has no runtime dependency at all. One more rule settled
while building it: a rate is money, so it is rounded to the currency's minor unit before it is multiplied, which
keeps the rate shown and the rate used the same.

**Addendum (2026-10-10, Phase 2 S6b).** A draft may hold lines that are not complete yet. With
`incomplete: "blank"` the engine carries a line that lacks its measurements, quantity, rate, amount or formula at
nothing and says what it lacks (`LineResult.missing`, warning `incomplete_line`), instead of refusing the whole
quote; anything typed wrongly (not a number, a negative, a formula that does not parse) is refused as before. The
API works every stored version out this way and refuses to send for approval or issue a version while a line is
unfinished, so an issued quote never contains one. The reason is practical: a quote started from a template has
rooms and items before it has measurements, and a person must be able to save half-way.

**Addendum (2026-10-10, Phase 4).** Billing uses the same engine and adds no arithmetic of its own anywhere else.

- **A contract is worth what its quote was worked out at.** Its value is kept taken apart (taxable amount per
  rate, each tax, the rounding, the total), and an invoice is a share of every one of those figures, given out by
  largest remainder (`splitValue`), so that the invoices add up to the contract figure by figure and each is for
  exactly the amount the payment schedule printed. Nothing is worked out afresh from a percentage and a tax rate.
- **The contract's value is the one source for what is still to be invoiced.** A change order is worked out like
  a small quote with the contract's own tax (`changeOrderValue`) and added to the value. From then on the lines
  of the schedule without an invoice share what is left (`openShares`): the value less every invoice with its
  credit notes taken off. While nothing has disturbed the plan, a line is for its planned share, so an untouched
  contract invoices exactly as before. A value below what has been invoiced is refused; a credit note comes first.
  The alternative, storing each change order's own split over the lines, was rejected: it cannot follow a credit
  note in part, and it leaves money that no line can invoice.
- **Credit notes and change orders are negative amounts of the same shape**, so one function adds everything up
  (`sumAmounts`) and one compares it with the value (`remainingValue`).
- **Summaries are sums of what each invoice says** (`moneySummary`, the list of what is due): a total on a screen
  is never worked out another way than the rows under it.
- **Documents freeze what they said.** An issued invoice, a receipt, a credit note and a signed change order do
  not change; the contract's own document shows the value that was signed, with later change orders listed.
- Raising an invoice and agreeing a change order lock the contract's row, so two of them cannot both work from
  the old value.
