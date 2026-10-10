# Phase 4 zero-cost audit

Method: the audit prompt in `PROMPTS.md`, applied to the branch `feat/phase-1-s1-design-system` on 2026-10-10 (commit
`bcc6990` plus the Phase 4 exit work). Sources: `docs/dependencies.md`, the lockfile, the compose files, the rule
guards, and the job times of every GitHub Actions run this month.

## 1. Dependencies and services added in Phase 4

Every item is free for commercial use. Versions and licences are in `docs/dependencies.md`.

| What | Items | Licence | Cost |
| --- | --- | --- | --- |
| Invoice arithmetic (`packages/calc`) | none: sharing a contract's value over milestones, credit notes, retention, change orders and the money summaries are our own code with no dependency | n/a | 0 |
| UPI QR code on an invoice | uqr, which draws the code inside the PDF; nothing is sent anywhere | MIT | 0 |
| Contract, invoice, receipt, credit note and change order PDFs | nothing new: the printer, the fonts and the object store of Phase 2 | as in Phase 2 | 0 |
| Accounting exports (CSV, Tally XML) | none: our own code writes the files | n/a | 0 |
| Signed copies and payment proofs | none: files are checked by their first bytes and kept in the workspace's own SeaweedFS | n/a | 0 |

**Not added: an e-signature service.** The plan named DocuSeal on your own server. Its free edition cannot be handed
a PDF through its API (that is a paid feature: about 240 USD per user per year plus 0.20 USD per signed document),
so an adapter would either cost money or not work. Nothing was built or installed; see P4-Q16 and section 5.

External services reached by Phase 4 code: **none**. A UPI payment is a QR code that the payer's own app reads;
bank details are text; a payment is recorded by staff with the proof attached. There is no payment gateway, no
bank connection and no accounting connection: the Tally file is saved by a person and imported by a person. So
there is no free-tier quota to meter and nothing to fall back from.

No AI provider, model or AI library was added in Phase 4. Invoice amounts, tax, credit notes, retention, change
orders, due dates and age bands are plain rules in `packages/calc` and `packages/config` (CLAUDE.md: "Never use AI
for pricing, BOQ, tax, validation or payment schedules").

## 2. Free-tier limits and current use

| Resource | Limit | Use now | Guard |
| --- | --- | --- | --- |
| GitHub Actions minutes (hosted) | 2,000 a month | about 1,450 minutes from 1 to 10 October: CI about 1,030, end-to-end about 390, the rest 30; worked out from the job times of all 170 runs, each job rounded up to the minute | infrastructure proofs run on a feature branch only when infrastructure changes; end-to-end stays manual; pushes are batched (two or three slices to a push) |
| Brevo e-mail, OpenStreetMap tiles | as in the Phase 1 audit | 0 (still off on the live site) | unchanged; invoice reminders use the same e-mail path and the same per-person choices |
| R2, Cloudflare for SaaS, Oracle Always Free | as in the Phase 0 audit | unchanged | unchanged |
| Node A memory | about 23 GiB free (shared with other applications) | no new container; the worker has one more job every 15 minutes (invoice reminders), which is one query per workspace | `mem_limit` in `infra/compose/node-a/app.yml`, unchanged |
| Node A disk | 1.9 TB | a contract PDF is 40 to 90 KB, an invoice 30 to 60 KB; a signed copy or a payment proof is at most 10 MB, at most 10 to a contract or a payment | upload limits in `packages/config/src/attachments.ts`; an older PDF of the same document is removed when a newer one is printed |

## 3. Hardcoded hostnames and direct AI calls

Run on this commit:

```
bash tooling/run-guards.sh
== check-allowlist       allow-list check ok
== scan-model-ids        model-id scan ok
== scan-ai-imports       ai-import scan ok
== check-langsmith       langsmith check ok
== check-hostnames       hostname check ok
== check-licences        licence check ok (610 packages)
== check-cross-arch-sql  cross-architecture sql check ok
== gitleaks              no leaks found
```

Phase 4 added no fixed address to application code. The export files carry no address at all.

## 4. Found by this audit and fixed during the phase

1. **A PDF sometimes never arrived.** The API handed the printing job to the worker inside the same database
   transaction that wrote the document, and a fast worker looked before the row was there. The worker now waits and
   looks again, and a document left waiting is queued again.
2. **A file that was too large was answered with "server error".** It is now refused with a plain "too large".
3. **An invoice taken back in part could never be invoiced again.** Since change orders, what a credit note takes
   back is again to be invoiced on the lines of the schedule that are left (P4-Q21).
4. **The contract's PDF would have shown a changed value under the old signature.** It now always shows the value
   that was signed, and lists the change orders agreed since.
5. **An amount just below nothing** (less than one whole rupee or dirham, negative) was written wrongly on screen.
6. **A filter on the catalogue page did not always start afresh on "Reset"** (it predates this phase), which made
   one end-to-end test fail now and then.

## 5. Decisions and risks that need you

1. **E-signature (P4-Q16).** Contracts and change orders are signed on paper or elsewhere, and the signed copy is
   attached. That works today and costs nothing. A signing service inside the product needs your choice between the
   ways listed under P4-Q16; nothing is built until then. Exit criterion 4 is therefore met only for "signed with
   the signing service switched off".
2. **An accountant's look before the first real invoice.** When a tax invoice is raised (P4-Q3), what it must show
   (P4-Q7), retention (P4-Q4), money against a proforma (P4-Q18), refunds (P4-Q19), what happens to the schedule
   after a change order or a credit note (P4-Q21), and the Tally file, which has not been imported into a real
   Tally (P4-Q11).
3. **The sample contract wording is not your terms (P4-Q14).** Replace it under Settings, Contract templates,
   with wording your lawyer agrees.
4. **Backups before real invoices.** Invoices, receipts and credit notes are records you must be able to produce.
   The backup steps (onboarding, section 6) and Node B are still to be done.
5. **The object store on Node A must be started again, once, with its keys** (from the Phase 2 audit; still open).
   Until then no PDF and no attached file works on the live site: `docs/runbooks/quote-pdf.md`.
6. **Nothing of Phases 2 and 4 is on the live site yet.** It is still on the tag `6814589`. After the Tailscale
   sign-in (`ssh hn@ai true`, open the link): build, deploy with `~/designos/deploy.sh <sha>`, and merge to `main`.
7. **Actions minutes for the rest of October.** About 550 minutes are left: roughly 25 pushes with an end-to-end
   run each. The lasting fix is still the self-hosted runner on Node A (`NODE_A_RUNNER`).
8. **Defaults to confirm**, all in `docs/plans/phase-4.md` section 5: P4-Q1 to P4-Q22.
9. **Tamil and Arabic wording** of the new screens and documents is machine-drafted and needs a native read (Q42),
   the accounting words above all (credit note, retention, change order).
