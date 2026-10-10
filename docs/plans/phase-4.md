# Phase 4 plan: contracts and billing

Status: written on 2026-10-10 with defaults, under the owner's standing instruction of 2026-10-09 ("build all the
remaining phases and do not stop"). Nothing here waits for approval; the questions in section 5 have a default each,
and an answer from the owner at any time changes the default.
Scope: PRD section 11 Phase 4 (M9 contracts and e-signature, M10 billing and payments).

**Why Phase 4 before Phase 3.** Phase 3 (AI router, floor plan, design studio, deck, client portal, custom
hostnames) may not be planned until the owner has decided Q32 (local models: keep or remove) and the AI model
choices (Rule 3). Those are the owner's to make, so Phase 3 waits. Phase 4 needs nothing from Phase 3 except the
client portal, and it is planned so that the portal can be added on top later: until then the client gets a PDF and
a signing link, and staff record what was paid.

## 1. What you get at the end

1. An accepted quote becomes a **contract** with one click: its number, the client, the value, the payment
   schedule, and a contract document made from your template (your clauses, with the quote's details merged in).
2. The contract is **signed**: through DocuSeal on your own server when it is set up, or signed on paper or
   elsewhere and uploaded. Either way the signed copy and who signed when are kept.
3. A **change order** adds to or takes from the contract's value after signing, with its own approval and
   signature, and the payment schedule follows.
4. **Invoices** come from the payment schedule: a proforma to ask for money, a tax invoice with a number from your
   series, a receipt when money arrives, a credit note to take an invoice back, and retention held until handover
   if you use it.
5. **Getting paid without a gateway**: a UPI QR code on the invoice in India, bank details elsewhere, "mark as
   paid" with the proof attached, and matching by reference number.
6. **Keeping track**: what is due and overdue by age, reminders to the person who looks after the account, and
   exports for the accountant (CSV and Tally XML).

**Exit criteria** (PRD 11 gives none for Phase 4, so these are proposed):

1. The reference quote (PRD 12.1), accepted, becomes a contract of 21,27,968; its three invoices (60 / 30 / 10) add
   up to exactly that, each with CGST and SGST that add up to the quote's; a credit note brings an invoice to zero.
2. The same in the UAE workspace in dirhams with 5% VAT.
3. All invoice arithmetic is in `packages/calc`, pure, with no floating-point numbers and no AI.
4. A contract can be signed with the signing service switched off (uploaded copy), and with it on (tested against
   a stand-in in CI; against a real DocuSeal once it runs on Node A).
5. The usual: two workspaces; every new table with row-level security and an isolation test; every change
   audited; English, Tamil and Arabic; accessibility checks; zero-cost audit; demo.

## 2. What is not in Phase 4

- The client's own view (portal: see the contract, sign, see invoices, pay): Phase 3 (M6). Phase 4 gives the
  client PDFs and a signing link.
- Card gateways (Razorpay, Stripe): the PRD makes them optional and off by default. Not written in Phase 4; the
  payment record has a place for the method so that an adapter can be added without changing data.
- Aadhaar eSign and qualified signatures: the PRD says these are signed outside the app and uploaded. The screens
  say so.
- Vendor bills and purchase orders: Phase 5.
- The platform's own subscription invoices to workspaces: Phase 6 (M17).
- No AI anywhere in this phase.

## 3. Slices

| # | Slice | What you see |
|---|---|---|
| S1 | **Engine: invoices.** In `packages/calc`: splitting a contract's value and its tax over the milestones so that the invoices add up to the contract to the last paisa; retention; credit notes; a change order's effect on what is still to be invoiced; the UPI payment text. Test-first, with the reference quote. | Nothing on screen; the fixtures pass. |
| S2 | **Contracts: data and API.** `contracts`, `change_orders`; a number per workspace; made from an accepted quote; states draft, sent for signature, signed, cancelled. | A contract exists on a project. |
| S3 | **Contract documents.** Contract templates with merge fields and a clause library; the contract PDF through the same printer as the quote. | Read and download the contract. |
| S4 | **Signing.** `packages/integrations/esign`: DocuSeal (self-hosted), a stand-in for tests, and "signed elsewhere, upload the copy". The signed file and the trail of who signed when are kept in the object store. | Send for signature; see it signed. |
| S5 | **Invoices.** `invoices`, `invoice_lines`; proforma and tax invoice from a milestone; numbering per series and financial year; the invoice PDF with UPI QR or bank details. | Raise and download an invoice. |
| S6 | **Payments.** `payments`: mark as paid with proof, part payments, receipts, matching by reference, credit notes, retention release. | An invoice goes from due to paid. |
| S7 | **Keeping track.** Ageing (what is due, by how long), reminders, exports (CSV, Tally XML), the contract's and the project's money at a glance. | The accounts person's list. |
| S8 | **Change orders and exit.** Change orders end to end; end-to-end tests for both workspaces; zero-cost audit; demo; docs. | Demo walkthrough. |

## 4. New dependencies (licences recorded in `docs/dependencies.md` before they are added)

| What | Why | Licence |
|---|---|---|
| A QR code generator (`qrcode`, or `uqr`) | the UPI QR on an invoice, drawn inside the document with no outside service | MIT |
| DocuSeal (container, unmodified) | e-signature on your own server | AGPL-3.0, run as a separate container as CLAUDE.md requires |

Nothing else is expected. Tally XML is plain text we write ourselves.

## 5. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| P4-Q1 | Contract numbers. | `C-<year>-<number>`, counted per workspace, the prefix editable, like quotes. |
| P4-Q2 | Invoice numbers. India asks for a consecutive series, unique in a financial year, of at most 16 characters. | `INV/<financial year>/<number>` (for example `INV/26-27/0001`), financial year from April in India and the calendar year elsewhere; proformas, receipts and credit notes each have their own series (`PI`, `RCT`, `CN`). Editable. |
| P4-Q3 | When is the tax invoice raised: when a milestone falls due, or when its money arrives? | When the milestone is billed: staff press "Raise invoice". A proforma can be sent first to ask for an advance; the tax invoice then follows when the money arrives, and refers to it. **This is a tax matter: please confirm with Blacker's accountant.** |
| P4-Q4 | Retention. | None by default. A workspace can set a percentage that is held back from each invoice and billed at handover. |
| P4-Q5 | How Blacker is paid. | The UPI ID and the bank account are typed in under Settings; until then an invoice shows no QR and no bank details, and says so on screen (not on the PDF). |
| P4-Q6 | DocuSeal on Node A. | Built behind an adapter and off by default. It is one more container on your server (about 500 MB of memory); bringing it up is yours to run, with a runbook. Until then contracts are signed elsewhere and uploaded. |
| P4-Q7 | What a tax invoice must show. | For India: your name, address and GSTIN; the client's name, address and GSTIN if they have one; place of supply; HSN or SAC per line; taxable value, rate and amount of CGST, SGST or IGST; total in figures and words. For the UAE: "Tax Invoice", your TRN, the client's TRN if they have one, VAT per line and in total in dirhams. **Please have the accountant check the first real invoice.** |
| P4-Q8 | Who does what. | The accounts role raises invoices, records payments and exports; the owner and the sales manager can too; a sales executive sees the invoices of their own projects. Contracts follow quotes: whoever may write quotes prepares a contract, whoever may approve quotes sends it for signature. |
| P4-Q9 | Credit notes. | A credit note takes back a whole invoice or part of it, with its own number and the same tax split as the invoice it refers to. |
| P4-Q10 | Rounding of an invoice. | An invoice is for exactly the amount the quote's payment schedule printed for its milestone (for the reference quote: 12,76,780.80, 6,38,390.40 and 2,12,796.80). The quote's rounding to the rupee is shared over the invoices and shown as its own small line, so that every column of the invoices adds up to the contract. Invoices are not rounded again one by one. |
| P4-Q11 | Tally. | Sales vouchers with the party ledger named after the client, one sales ledger, and one ledger each for CGST, SGST, IGST, VAT and rounding; the ledger names are editable (Settings, Billing). A credit note is a Credit Note voucher. Payments are not sent to Tally (they are in the CSV). **The accountant should try the first export in a test company.** |
| P4-Q12 | Reminders. | Staff are told (in the app, and by e-mail or push by their own choices) three days before an invoice is due, on the day, and every seven days after. Nothing is sent to the client automatically in Phase 4. |
| P4-Q13 | Can a signed contract be cancelled? | No. A contract can be cancelled (with a reason) until it is signed; after that its value changes through a change order, and what was invoiced is taken back with credit notes. A cancelled contract stays on record, and its quote can get a new one. |
| P4-Q14 | The wording of your contracts. | Blacker starts with a short sample ("Interior works agreement (sample wording)": parties, scope as in the quote, price, payment, changes). **It is a place to start, not legal advice and not your terms.** Please replace it with wording your lawyer agrees, under Settings, Contract templates. Other workspaces start without a template. |
| P4-Q15 | Which files may be attached as a signed copy, and how large? | A PDF, or a photograph as JPEG or PNG; at most 10 MB each; at most 10 files on a contract. Only someone who may send contracts out attaches or removes one. |
| P4-Q16 | **E-signature through DocuSeal: the free edition cannot be handed a PDF through its API.** Checked on 2026-10-10 on DocuSeal's own pages: sending a PDF (or HTML, or DOCX) for signature through the API is a Pro feature (about 240 USD per user per year, plus 0.20 USD per signed document). The free self-hosted edition has an API and webhooks, but only for templates that were built by hand in DocuSeal's own screen. Your zero-cost rule forbids the paid edition. Which way do you want? (a) Staff open DocuSeal themselves, upload the contract PDF there, send it, and attach the signed copy here: free, works today, two screens. (b) A hand-built "signature page" template in DocuSeal that this app fills in (contract number, value, the PDF's checksum) and sends by itself: free and one click, but the client signs that page, not the contract's own pages. (c) Another free self-hosted tool that takes a PDF through its API (Documenso and OpenSign are candidates; each would need checking and an ADR). (d) Pay for DocuSeal Pro, as an adapter that is off unless you switch it on. | **(a)**: nothing more is built for now. Contracts are signed on paper or in a tool of your choice, and the signed copy is attached (S4 part 1). The adapter package is written once you choose, because (b), (c) and (d) are three different programs. |
| P4-Q17 | When does an invoice fall due, and what about the client's own tax number? | An invoice falls due 7 days after it is issued; the number of days is a billing setting, and the due date can be typed when an invoice is issued. A client's tax number (GSTIN, TRN) is typed when their invoice is issued and printed on it; clients have no field for it yet. |
| P4-Q18 | Where is money recorded when it arrives for a proforma? | On the tax invoice. A proforma only asks; when the money arrives, the tax invoice of that milestone is raised and issued and the payment is recorded on it (this is the order P4-Q3 describes). **For the accountant, with P4-Q3.** |
| P4-Q19 | Can an invoice that is already paid be credited (a refund)? | Not directly. A credit note takes back what is still open on an invoice. For money that came in and goes back, the payment is taken back first (with the reason, for example "refunded") and the invoice is then credited. Refunds as records of their own are not built. **For the accountant.** |
| P4-Q20 | What is a change order made of? | Typed lines, each with what it is and an amount, added or taken off. It is taxed exactly like the contract's quote (same rates and place of supply; amounts before tax or with tax inside, as the quote has them). It is not built from catalogue items with measurements; for a large addition, a new quote and a contract of its own is the other way. Numbered per contract: CO-1, CO-2. |
| P4-Q21 | What happens to the payment schedule when the contract's value changes? | Invoices that exist stay as they are. What is left of the new value is shared over the lines of the schedule that have no invoice yet, by their percentages. When every line is invoiced already, what is left becomes one more line to invoice, named after the change orders. A change that would leave the contract worth less than has been invoiced is refused until a credit note takes the difference back. The same rule now holds after a credit note in part: what it took back is again to be invoiced on the lines that are left (before, it could not be invoiced at all). **For the accountant.** |
| P4-Q22 | Who agrees to a change order, and how? | Whoever may write contracts writes it; whoever may approve contracts records that the client agreed (who, and on which day), which is the moment the contract's value changes. There is no separate approval step inside the firm, and no e-signature (see P4-Q16); a signed paper copy is attached to the contract's signed copies. Once agreed it cannot be changed or removed: it is reversed by another change order. |

## 6. What I need from you during the phase

- Blacker's GSTIN, PAN, registered address, UPI ID and bank details (Q9, Q15, P4-Q5), for real invoices. Until then
  the fields are empty and the screens say what is missing.
- An accountant's look at P4-Q3, P4-Q7, P4-Q11 and P4-Q21 before a real invoice goes out.
- DocuSeal on Node A when you want e-signature (P4-Q6).
- Deploys, as before. Nothing since the first slice of Phase 1 is on the live site yet.

## 7. Risks

- **Tax and invoicing rules are law, and I am not an accountant.** The engine is exact and tested, but which
  document is raised when, and what it must say, needs a professional's confirmation per country.
- **GitHub Actions minutes**: about 770 of 2,000 are left for October. Phase 4 is mostly engine, API and screens,
  which are cheap; pushes are batched, one end-to-end run per slice that changes screens.
- **Without the client portal**, sending a contract or an invoice to a client means downloading the PDF and sending
  it yourself. That is how Blacker works today; the portal improves on it in Phase 3.
- **DocuSeal cannot be run on the development Mac** (Docker is not available there), so the real service is first
  exercised in CI and then on Node A.

## 8. Progress log

- 2026-10-10: plan written. Phase 3 planning waits for Q32 and the AI model choices.
- 2026-10-10, S1 engine (done in code): `packages/calc/src/invoice.ts`. A contract's value is the quote's own
  figures taken apart (taxable amount per rate, each tax, rounding); `splitValue` shares it over milestones by
  largest remainder, each figure on its own, so that every invoice is the amount the schedule promised and every
  column adds up to the contract; `creditFor` (whole or part of an invoice), `remainingValue` (after a change
  order; says when a credit note is needed first), `retentionOn`, and `upiPaymentUri`. Tests with the reference
  estimate: 12,76,780.80 + 6,38,390.40 + 2,12,796.80 = 21,27,968.00, with CGST and SGST adding up to the quote's;
  the same for the UAE fixture. Numbering (`INV/26-27/0001`, financial year from April in India) and the
  vocabulary are in `packages/config/src/billing.ts`.
- 2026-10-10, S2 contracts, data and API (done in code): migration `0027_contracts.sql` (`app.contracts`, row-level
  security, one contract in force per quote), `packages/db/src/contracts.ts`, and the API
  (`apps/api/src/contracts/`): `POST /quotes/:id/contract` makes a contract from the accepted version, with the
  value exactly as the quote was worked out (taxable amount per rate, each tax, rounding) and its payment schedule;
  `GET /projects/:id/contracts`, `GET/PATCH/DELETE /contracts/:id`, and the steps `send`, `sign` (who signed, and
  on which day, never a day to come) and `cancel` (with a reason). New permissions `contracts.read`, `.write`,
  `.approve`, given to the roles that have the matching quote permission (P4-Q8). A quote that has a contract cannot
  be removed. Numbers are `C-<year>-<number>` from a counter of their own (`packages/db/src/counters.ts`, which
  quotes now share). Decisions taken here: a signed contract is not cancelled (P4-Q13, new); the `change_orders`
  table moves to S8, where change orders are built end to end; the contract prefix becomes editable together with
  the billing settings in S5.
- 2026-10-10, S2 contracts, screens (done in code): an accepted quote shows a **Contract** card with "Make the
  contract"; the contract page (`/t/<slug>/contracts/<id>`) shows what was agreed (taxable amount, each tax, the
  total in figures and words, retention), the payment schedule and the history, and offers what the API allows:
  change the title or the retention, mark as sent for signature, record the signature (who signed, which day),
  cancel with a reason, remove a draft. The project lists its contracts; a quote with a contract no longer offers
  "Delete". English, Tamil and Arabic (machine-drafted, Q42). End-to-end test `phase4-contracts.spec.ts`.
- 2026-10-10, S3 part 1, contract wording (done in code): migration `0028_contract_wording.sql` (`contract_templates`
  with one default per workspace, `contract_clauses`, and `document` / `merged_at` on a contract). A wording is
  sections of clauses in plain text with merge fields in double braces (`packages/config/src/contract-document.ts`:
  nine fields, `mergeDocument`). A new contract gets a copy of the default template, or of the one chosen. While it
  is a draft the wording can be changed, with clauses typed or taken from the library; the page shows it with the
  fields filled in and lists what cannot be filled in (something that is no field, or a field with nothing to
  give, such as the address of a project that has none). Such a contract does not go out. When it goes out the
  fields are filled in for good, so a later change of a name does not change a contract that was sent. Settings,
  Contract templates keeps templates and the clause library (permission `contracts.templates.manage`: owner and
  sales manager). The value, the payment schedule and the signature lines are not wording: the document adds them
  from the contract (S3 part 2, the PDF). New question P4-Q14 (the sample wording is not legal advice).
- 2026-10-10, S3 part 2, the contract PDF (done in code): `ContractDocument` in `packages/pdf-templates` (the
  workspace's letterhead, the parties, the numbered wording, the value with its taxes and the total in words, the
  payment schedule, what is held back, and signature lines; "Draft" across it until it goes out; who signed and
  when once that is recorded; English, Tamil, Arabic right to left). Printed by the worker's new job
  `document-pdf` from a row in the new table `app.documents` (migration `0029`), which invoices will use too.
  `POST /contracts/:id/pdf` and the download endpoints work like the quote's: the same contract, letterhead and
  language is the same file; a damaged file is made again; a cancelled contract is not printed; a removed draft
  takes its files with it. The contract page has a "Download PDF" panel. The printed page was looked at in English
  and Arabic. S3 is complete.
- 2026-10-10, S4 part 1, signed outside the app (done in code): a signed contract carries its **signed copy**: a
  PDF or photographs of the pages, attached by someone who may send contracts out. A file is what its first bytes
  say it is, whatever its name or the browser claims; its name is cleaned; it is kept in the object store with its
  SHA-256, who attached it and when (`app.attachments`, migration `0030`, which payment proofs will use too), and
  the audit event keeps the contract with its files' checksums. A copy is always downloaded, never shown in the
  page; one that has changed in the store is reported, not handed out. The page carries the PRD's note: signatures
  recorded here are simple signatures, and a contract that needs Aadhaar eSign or a qualified signature is signed
  outside the app. Found on the way: a request body over the limit, or JSON that is not JSON, answered "500";
  both now answer as the sender's mistake (413 and 400) and are no longer reported as errors. This part meets exit
  criterion 4's first half (signed with the signing service switched off). New question P4-Q15.
- 2026-10-10, S4 part 2, the signing service: **waiting for the owner (P4-Q16)**. The plan assumed DocuSeal's free
  edition could be sent a PDF through its API; it cannot (a paid feature). No adapter was written, so that nothing
  is built on a guess; S4 part 1 covers signing without a service. Exit criterion 4's second half stays open.
- 2026-10-10, S5 part 1, billing settings (done in code): the firm's tax number, HSN or SAC code, UPI ID, bank
  account, the prefix of each series and of contracts, the days until an invoice is due and the month the
  financial year starts in (`packages/config/src/billing.ts`, `GET/PUT /billing-settings`, Settings > Billing).
  Everything may be empty; the page and the API say what an invoice would lack. Contracts now take their prefix
  from here (P4-Q1). New permissions `invoices.read` (owner, sales manager, accounts, sales executive) and
  `invoices.write` (owner, sales manager, accounts), as in P4-Q8.
- 2026-10-10, S5 part 2, invoices, data and API (done in code): migration `0031_invoices.sql`,
  `packages/db/src/invoices.ts`, `apps/api/src/billing/invoices.controller.ts`. A proforma or a tax invoice is
  raised in draft for a line of a signed contract's payment schedule; its amounts are that line's share of the
  contract's value from `splitValue`. Issuing gives it the next number of its series in the financial year its
  date falls in (`INV/26-27/0001`; a refused attempt uses no number), its due date, and a copy of what the
  document says about the firm, the client and how to pay, so that later changes to the settings do not change an
  issued invoice. An issued invoice in rupees carries the UPI payment text for its QR code. A draft can be
  removed; an issued proforma can be cancelled with a reason; an issued tax invoice waits for the credit note of
  S6. **Exit criteria 1 and 2 hold at the API**: the reference estimate's contract of 21,27,968 gives invoices of
  12,76,780.80, 6,38,390.40 and 2,12,796.80 whose taxable amounts, CGST, SGST and rounding each add up to the
  contract's; the UAE contract's three invoices add up in dirhams with VAT. One table holds an invoice with its
  amounts (no separate `invoice_lines`: an invoice of a milestone has one line per tax rate, which the amounts
  already are). New question P4-Q17.
- 2026-10-10, S5 part 3, invoice screens (done in code): a signed contract shows an **Invoices** table, one row per
  line of its payment schedule, with "Raise" for a tax invoice and for a proforma, or the invoice that exists. The
  invoice page (`/t/<slug>/invoices/<id>`) shows the amounts, what the invoice says once issued, its history, and
  what it would lack if issued now (with a link to Settings > Billing); it issues a draft (date, due date, the
  client's tax number, a note), cancels an issued proforma and removes a draft. The project lists its invoices.
  English, Tamil and Arabic. End-to-end tests for raising and issuing an invoice and for the billing settings.
- 2026-10-10, S5 part 4, the invoice PDF (done in code): `InvoiceDocument` in `packages/pdf-templates` (letterhead,
  who it is for with their tax number, invoice number, date, due date, contract number, place of supply, the
  firm's tax number, the milestone with its HSN or SAC code and tax rate, taxable amount, each tax, rounding,
  total in figures and words, a **UPI QR code** with the UPI ID, the bank account, a note, who signs). The QR code
  is drawn inside the page by `uqr` (MIT, no dependencies, recorded in `docs/dependencies.md`) from the engine's
  UPI text: amount and invoice number are in it, so the payer's app shows both. An issued invoice is printed
  through the same job as a contract (`document-pdf`, kind `invoice`, migration `0032`); a draft or a cancelled
  one is not printed. The invoice page has a "Download PDF" panel. A full invoice was printed and looked at: one
  page in English, Tamil and Arabic. S5 is complete; what an Indian tax invoice must show (P4-Q7) is on the page
  as far as the workspace has filled it in. **An accountant should check the first real invoice.**
- 2026-10-10, S6 part 1, payments (done in code): money is recorded against an issued tax invoice, in part or in
  full, never more than is outstanding (`paymentState` in `packages/calc` decides, with the invoice held locked):
  amount, how it came (UPI, bank transfer, cash, cheque, card, other), the day, the bank's reference and a note.
  Each payment gets a receipt number (`RCT/26-27/0001`); the invoice becomes partly paid or paid. A reference that
  another payment already carries is refused unless the person says it is a different payment, which catches the
  same money typed twice; `GET /payments?reference=` finds a payment from a line of a bank statement. A proof (PDF,
  JPEG, PNG) can be attached when recording or later. A payment recorded by mistake is taken back with a reason,
  never removed; its receipt number stays used and the invoice is open again. Migration `0033_payments.sql`,
  `packages/db/src/payments.ts`, `apps/api/src/billing/payments.controller.ts`, the Payments card on the invoice
  page. Still to come in S6: the receipt as a PDF, credit notes, retention. New question P4-Q18.
- 2026-10-10, S6 part 2, credit notes (done in code): an issued tax invoice is taken back with a credit note, for
  everything still open or for a part, with the invoice's own split between taxable amount and each tax
  (`creditFor`; P4-Q9). It gets the next number of its series (`CN/26-27/0001`) and is never changed. What an
  invoice is still for, what was paid and what is outstanding are worked out in one place
  (`apps/api/src/billing/invoice-balance.ts`, with `packages/calc`). Credited in full, the invoice is "credited"
  and its milestone can be invoiced again; this meets the last part of exit criterion 1 ("a credit note brings an
  invoice to zero"). What is paid is not credited (P4-Q19, new). Migration `0034_credit_notes.sql`,
  `packages/db/src/credit-notes.ts`, `POST /invoices/:id/credit-notes`, and the credit notes on the invoice's
  Payments card. Still to come in S6: the receipt and the credit note as PDFs, and retention.
- 2026-10-10, S6 part 3, receipts and credit notes as PDFs (done in code): a **receipt** (who paid how much, how,
  on which day, the reference, for which invoice; `ReceiptDocument`) and a **credit note** (laid out as the invoice
  it takes back, under its own heading, with the invoice's number and the reason, its amounts as amounts of more
  than nothing). Both are printed through `document-pdf` (kinds `receipt` and `credit_note`, migration `0035`).
  The part every printed document shares in the API (ask, where it stands, hand out the file, forget a damaged
  one) is one service now, `apps/api/src/common/printed-documents.ts`; the quote's, the contract's and the
  invoice's endpoints still carry their own copy and can move to it later. Each payment and each credit note on
  the invoice page has a "PDF" button. With this, all four documents of PRD M10 exist: proforma, tax invoice,
  receipt, credit note. Still to come in S6: retention.
- 2026-10-10, S6 part 4, retention (done in code): a contract's retention percentage (set while it is a draft) is
  shared over its milestones by `retentionOn`, and each invoice keeps its share. The tax invoice is still for the
  whole amount; the held part is shown on the invoice, on its PDF ("Held back until handover", "Payable now") and
  in its payments ("Due now"), and the UPI QR code asks for what is payable now. At handover someone who may
  approve contracts **releases the retention** on the contract, once; what was held then falls due on every
  invoice. This reads P4-Q4's "billed at handover" as "falls due at handover": a second invoice for the held part
  would charge tax twice. **For the accountant, with P4-Q3.** Migration `0036_retention.sql`, `payableNow` in
  `packages/calc`, `POST /contracts/:id/release-retention`. S6 is complete.
- 2026-10-10, S7 part 1, what is due (done in code): `GET /invoices` and the page **Invoices** in the main menu
  (for whoever reads invoices): the issued tax invoices of the projects the reader can see that are not paid in
  full, oldest due date first, each with what is still to come, what of it is due now (the rest is held back until
  handover) and how many days it has been due, and the totals per currency and age band (not due, 1 to 30, 31 to
  60, 61 to 90, more than 90 days). An invoice with nothing due now is not overdue, whatever its date. The bands
  are in `packages/config/src/billing.ts` (`ageing`), the sums are `packages/calc`'s, and one query brings the
  invoices with their payments and credit notes summed up (`findInvoiceBalances`). Still to come in S7:
  reminders (P4-Q12), exports (CSV and Tally XML, P4-Q11), and the money of a contract and a project at a glance.
- 2026-10-10, S7 part 2, reminders (done in code): those who bill (`invoices.write`) are told about an invoice
  three days before it falls due, on the day, and every seven days after, while something of it is due now
  (P4-Q12). In the app always; by e-mail and push by each person's own choice, like every other notification
  (a new kind `invoice_due`; migration `0037_invoice_reminders.sql`). The worker's new job `invoice-reminders`
  runs every 15 minutes and takes each workspace on its own day; an invoice is reminded of once a day
  (`invoices.last_reminder_on`). Nothing is sent to the client. Still to come in S7: the exports and the money of
  a contract and a project at a glance.
- 2026-10-10, S7 part 3, the accountant's exports (done in code): on the **Invoices** page, those who bill choose
  a range of days (a year at most) and save three files: tax invoices and credit notes as CSV (one row each, a
  credit note in the negative, each tax in its own column), payments as CSV (one taken back is listed with the
  reason), and the same invoices and credit notes as Tally vouchers in XML (P4-Q11). API: `GET /exports/invoices.csv`,
  `/exports/payments.csv`, `/exports/tally.xml` (`invoices.write`; only the projects the reader can see; 5,000
  documents a file). The ledger names are six new fields in the billing settings (defaults Sales, CGST, SGST,
  IGST, VAT, Round Off; a sales tax posts to the VAT ledger). Text cells are guarded against spreadsheet formulas;
  the files start with the UTF-8 mark so that Tamil and Arabic names open correctly. Proformas and drafts are not
  exported. Not checked against a real Tally: the accountant should import the first file into a test company
  (P4-Q11). Also fixed here: the catalogue's filter form now starts afresh on "Reset" (a flaky E2E step).
  Still to come in S7: the money of a contract and a project at a glance.
- 2026-10-10, S7 part 4, money at a glance (done in code): a card on a signed contract and on a project (its
  signed contracts together, per currency) says what they are worth, what has been invoiced (credit notes taken
  off) and what is still to be, what was received, and what is invoiced and still to come; when a retention is
  held, also what of that is due now and what is held back until handover. The engine's new `moneySummary` works
  it out from each invoice, so the card says the same as the invoices do one by one. API: `GET /contracts/:id/money`
  and `GET /projects/:id/money` (`invoices.read`). Also fixed: an amount just below nothing (less than one whole
  unit) was shown wrongly. **S7 is complete.** Next: S8, change orders and the Phase 4 exit.
- 2026-10-10, S8 part 1, change orders (done in code): a signed contract has a section **Change orders**. A
  change order is written as lines that add or take off, with an amount each; the page shows what it would do to
  the contract's value, with tax, before anything changes. Recording the client's agreement changes the value
  (migration `0038_change_orders.sql`; `changeOrderValue` and `openShares` in the engine's new `change-order.ts`;
  `ChangeOrdersController`; `apps/api/src/billing/contract-plan.ts`). From then on the lines of the schedule that
  are not invoiced share what is left of the new value, and the invoice table, the money card and the next
  invoice all show the new amounts; while nothing has changed, every line is for exactly its planned amount, as
  before (P4-Q10 holds). Decisions taken here are P4-Q20 to P4-Q22 (new). Raising an invoice and agreeing a
  change order take the contract one at a time, so that two of them cannot both read the old value. Still to
  come in S8: the change order as a PDF to hand to the client, then the Phase 4 exit (end-to-end run in both
  workspaces, zero-cost audit, demo script, docs).
- 2026-10-10, S8 part 2, the change order as a PDF (done in code): each change order has **Download as PDF**. A
  draft prints with "Draft" across it and a line for the client to sign; an agreed one says who agreed and when.
  It shows the lines, the change with its tax, and the contract's value before and after, in English, Tamil or
  Arabic (migration `0039_change_order_documents.sql`; `packages/pdf-templates/src/change-order.tsx`; the same
  printing path as receipts). The contract's own PDF now stays the contract **as it was signed**: its value is
  the signed one, and the change orders agreed since are listed under it with what the contract is worth now.
  Still to come: the Phase 4 exit (end-to-end run in both workspaces, zero-cost audit, demo script, docs).
- 2026-10-10, S8 part 3, the exit (done in code): an end-to-end test takes the UAE workspace from an accepted
  quote in dirhams with VAT to a signed contract, an invoice, a payment and an agreed change order, in English and
  in Arabic (`apps/web/e2e/phase4-exit.spec.ts`); Blacker's own path is `phase4-contracts.spec.ts`. The zero-cost
  audit is `docs/audits/phase-4-zero-cost-audit.md`, the demo script `docs/demo/phase-4-demo.md`, and the design
  decisions are an addendum to ADR-0004. **Where the exit criteria stand:** 1 (the reference quote as a contract of
  21,27,968 with three invoices that add up, and a credit note to zero), 2 (the same in dirhams with VAT), 3 (all
  arithmetic in `packages/calc`) and 5 (two workspaces, row-level security and an isolation test for every new
  table, audit, three languages, accessibility, audit, demo) are met. 4 is met for "signed with the signing
  service switched off"; the part "with it on" waits for your answer to P4-Q16. **Phase 4 is complete in code
  except for that.**

