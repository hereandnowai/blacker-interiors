# Phase 4 demo script

About 30 minutes. Everything runs on a laptop with `bash infra/scripts/dev-stack.sh` and
`bash infra/scripts/dev-run.sh` (the worker starts too, and prints the PDFs), or on the live site once the newest
version is deployed. Sign in as the Blacker sales manager (`sales@blacker.example`) unless a step says otherwise.
Nothing in this phase calls an outside service, and no AI is involved anywhere in it.

Before you start, have a quote that the client has accepted (Phase 2 demo, section 4), or use the seeded project
"Sample apartment (reference estimate 216/4)": issue its quote and mark it as accepted.

## 1. From an accepted quote to a signed contract (7 min)

1. **Make the contract.** On the accepted quote, the card "Contract": choose the wording ("Interior works agreement
   (sample wording)") and press "Make the contract". It gets a number (`C-2026-0001`) and keeps what was agreed:
   the value taken apart (taxable amount, CGST, SGST, rounding, total, the amount in words) and the payment
   schedule 60 / 30 / 10.
2. **The wording.** It is a copy of the template with the merge fields filled in: the client's name, the address,
   the contract's number and value. "Change the wording": add a clause, take one from the clause library, type
   `{{property.address}}` on a project without an address and see it listed under "To check". A contract with a
   field that cannot be filled in does not go out.
3. Settings, "Contract templates" (as the owner): the templates and the clause library. **The sample is a place to
   start, not your terms.**
4. **The PDF.** "Download PDF": letterhead, parties, numbered clauses, value, schedule, signature lines. While the
   contract has not gone out it says "Draft" across the page.
5. **Retention.** "Change the title or the retention": 5. The contract now says that 5% of each invoice is held
   back until handover.
6. **Sent, then signed.** "Mark as sent for signature": the wording is fixed from here on. "Record the signature":
   who signed for the client, and on which day. Attach the signed paper under "Signed copy" (a PDF or a photo).
   There is no e-signature service yet; that is your decision P4-Q16.

## 2. Invoices from the payment schedule (6 min)

1. Settings, "Billing" (as the owner): the tax number, the HSN or SAC code, the UPI ID and the bank account, the
   number prefixes, the days until an invoice is due. The page lists what an invoice would still lack.
2. On the signed contract, "Invoices": one row for each line of the schedule, with its amount. "Raise" a proforma
   for the advance to ask for money; "Raise" the tax invoice when it is billed.
3. **A draft invoice** shows its share of the contract: taxable amount, each tax, the total, the amount in words,
   what is held back as retention and what is to be paid now. For the reference quote the three invoices are
   12,76,780.80, 6,38,390.40 and 2,12,796.80, and they add up to 21,27,968 to the paisa, tax by tax.
4. **Issue it.** It gets the next number of its series for the financial year (`INV/26-27/0001`), its due date,
   and from now on it does not change.
5. **The PDF.** "Download PDF": a tax invoice with your GSTIN, the client's, place of supply, the tax split, the
   amount in words, the bank details and a UPI QR code for the amount that is to be paid now. Scan it with any UPI
   app: payee, amount and reference are filled in. Nothing is sent to anyone by the system.

## 3. Getting paid (5 min)

1. On the issued invoice, "Payments": the amount still to come is offered. Record a part of it with how it came
   and the reference (UTR). The invoice is "Partly paid" and the payment has a receipt number (`RCT/26-27/0001`).
   "Download receipt".
2. Type the same reference again: the page asks whether this really is another payment.
3. Attach the proof (a screenshot or a PDF) to the payment.
4. A payment typed by mistake: "Take this payment back", with the reason. It stays on record, marked "Taken
   back", and its receipt number stays used.
5. **A credit note.** On an invoice that was raised too early: "Issue a credit note", whole or in part, with the
   reason. It has its own number (`CN/26-27/0001`) and the same tax split as the invoice. Taken back in full, the
   line of the schedule is free for a new invoice.
6. **Handover.** On the contract, "Release the retention": what was held back falls due on every invoice.

## 4. Keeping track (5 min)

1. **Invoices** in the main menu: what is due and overdue, oldest first, with the totals by age (not due, 1 to 30
   days, 31 to 60, 61 to 90, more). "Show paid invoices too".
2. **Reminders.** The people who bill are told three days before an invoice is due, on the day, and every week
   after: in the bell, and by e-mail or push if they chose that. Nothing goes to the client.
3. **For your accountant** (bottom of the Invoices page): choose the days and save the invoices and credit notes
   as a spreadsheet file, the payments as a spreadsheet file, and the vouchers for Tally as XML. Settings,
   "Billing": the names your Tally has for the sales and tax ledgers. **Ask the accountant to import the first
   file into a test company.**
4. **Money at a glance** on a contract and on a project: contract value, invoiced, still to invoice, received,
   still to come, and what of that is held back.

## 5. A change order (5 min)

1. On the signed contract, "Change orders", "Write a change order": what it is about, then lines that are added
   or taken off, each with an amount (for example a swing added for 10,000 and a loft taken off for 5,000).
2. The draft shows what it would do: the change before tax, the tax, the change to the contract's value, and the
   value now and if agreed. Nothing has changed yet. "Download as PDF": the change order with "Draft" across it and
   a line for the client to sign.
3. "Record the client's agreement": who agreed, and when. The contract is now worth the new value. In "Invoices",
   the lines that already have an invoice are as they were; the lines that are left share the rest. "Money at a
   glance" follows.
4. Try to take off more than is left to invoice: it is refused, and says that a credit note comes first.
5. The contract's own PDF still shows the value that was signed, and lists the change orders agreed since.

## 6. Another country (2 min)

Sign in as `sales@test-interiors.example` (the UAE workspace, which opens in Arabic). The same path in dirhams:
5% VAT instead of GST, invoice numbers by the calendar year (`INV/2026/0001`), bank details instead of a UPI code,
and every screen and document right to left.

## What to say about cost

Invoice arithmetic is our own code; documents are printed by our own worker; the UPI code is drawn inside the PDF
and read by the payer's own app; files stay in our own object store; exports are files a person saves. Phase 4
added no service and no recurring cost (`docs/audits/phase-4-zero-cost-audit.md`). The one thing that would cost
money, an e-signature service that takes our PDFs, was not added.
