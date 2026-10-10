# Phase 6 plan: after-sales, analytics, administration, public API and webhooks

Status: written on 2026-10-10 with defaults, under the owner's standing instruction of 2026-10-09 ("build all the
remaining phases and do not stop"). Nothing here waits for approval; the questions in section 5 have a default each,
and an answer from the owner at any time changes the default. No code is written yet: Phase 3 is being built first
(its design half, S1 to S8, is under way).
Scope: PRD section 11 Phase 6 (M14 after-sales, M17 analytics, M18 administration, the public API and webhooks).
PRD 11 gives no exit criteria for this phase, so section 1 proposes them.

No AI is used anywhere in this phase. The AI parts of M18 (keys, allowances, usage, kill switch) are screens over
what Phase 3 builds in its AI slices (S11 on) and are planned there; this plan only names where they will sit.

## 1. What you get at the end

1. **Service tickets.** After handover, a client's problem is a ticket on the project: what is wrong, photos, who
   deals with it, by when, what was done. It says whether the item is still under warranty.
2. **Warranty and AMC.** A handed-over project has its warranty (what, from when, for how long), taken from the
   handover pack. An annual maintenance contract is a record with its visits and its yearly invoice (raised with
   the billing of Phase 4).
3. **How happy the client was.** After handover, staff send a link (by WhatsApp click-to-chat or e-mail); the
   client gives a score from 0 to 10 and a few words. The numbers add up to an NPS per month. A client who agrees
   can be asked for a review on a site you name.
4. **Referrals.** A client can be marked as the one who sent a new lead; you see who sent whom and what came of
   it, and you can note the thank-you that was given.
5. **Reports** on what the system already knows: pipeline and conversion by source, win rate and deal size,
   project margin as estimated against as bought, cash flow and overdue payments, delays against the agreed plan,
   designers' load, and how much of each free allowance is used. Each report can be saved as a CSV file.
6. **Administration in one place.** A first-run wizard for a new workspace; users and roles; numbering, branding
   and templates (they exist already, scattered: they get one menu); an export of the workspace's data.
7. **A public API and webhooks.** A workspace makes API keys for its own programs; a program reads leads, clients,
   projects, quotes and invoices and adds leads. The workspace names addresses that are told when things happen
   (a lead arrives, a quote is accepted, an invoice is paid), each call signed.
8. **For you as the platform owner:** the list of workspaces with what each uses, billing a workspace for its
   subscription with the invoices of Phase 4, and system health next to the backup page that exists.

**Exit criteria** (proposed):

1. A ticket is raised on a handed-over project, is shown as under warranty, is dealt with and closed; the client's
   score is collected through a link without signing in, and counted once.
2. Every report's figures equal what the screens of Phases 1 to 5 show for the same days (tested against the
   reference data), and every report exports as CSV.
3. A program with an API key adds a lead and reads it back; a wrong or withdrawn key is refused; a workspace's key
   never reads another workspace's data.
4. A webhook is called when a quote is accepted, with a signature the receiver can check; a receiver that is down
   is tried again and then given up on, and that is shown.
5. The usual: two workspaces; every new table with row-level security and an isolation test; every change
   audited; English, Tamil and Arabic; accessibility checks; zero-cost audit; demo.

## 2. What is not in Phase 6

- Charts drawn with a charting library. Reports are tables with simple bars drawn by us; a library can follow if
  the tables are not enough (P6-Q6).
- XLSX export: CSV opens in every spreadsheet program, and writing XLSX needs a library (P6-Q7).
- A referral programme with automatic rewards or payouts: who referred whom is recorded, the reward is noted by
  hand (P6-Q4).
- Review collection through the API of a review site: a link to the site you name is sent, nothing is posted for
  the client.
- OAuth for the public API: keys only (P6-Q9).
- The AI settings and the AI dashboards of M18: with Phase 3's AI slices.
- The general document store (M16): in no phase of the PRD (see P3-Q12).

## 3. Slices

| # | Slice | What you see |
|---|---|---|
| S1 | **Warranty.** A project's warranty terms and dates, from the handover; "under warranty until" on the project. | A warranty card on a handed-over project. |
| S2 | **Service tickets.** Tickets on a project with photos, who deals with it, due day, visits and what was done; open, in hand, done, closed; warranty or chargeable. | A Service menu entry and a project's tickets. |
| S3 | **AMC.** A maintenance contract for a project: period, what it covers, planned visits, its invoice through Phase 4's billing. | AMC on a project, due visits in "My day". |
| S4 | **Feedback.** A signed, expiring link to a one-question form; scores per month and NPS; "ask for a review" with your link. | The client's score on the project; an NPS figure. |
| S5 | **Referrals.** "Referred by" on a lead; the referrer's page lists who they sent and what came of it. | Referral source on leads and clients. |
| S6 | **Reports 1: sales and money.** Pipeline, conversion by source, win rate, deal size, cash flow, overdue. | A Reports menu with tables and CSV. |
| S7 | **Reports 2: delivery.** Margin estimated against bought, delays against the baseline, designers' load, free allowances used. | More reports, same shape. |
| S8 | **Administration.** One Settings menu; users and roles (invite, change role, switch off); the first-run wizard; export of the workspace's data as a zip of CSV files. | Settings in one place. |
| S9 | **API keys and the public API.** Keys with a name, a scope and a last-used day, shown once; `/api/v1` for leads, clients, projects, quotes, invoices (read) and leads (write); rate limits; the OpenAPI file. | Settings, "API keys". |
| S10 | **Webhooks.** Addresses, which events, a secret; signed calls from the worker with retries; a log of the last calls with "send again". | Settings, "Webhooks". |
| S11 | **Platform owner.** Workspaces with usage; subscription invoices to a workspace through Phase 4's billing; health. | More on the admin pages. |
| S12 | **Exit.** End-to-end tests for both workspaces; zero-cost audit; demo; docs. | Demo walkthrough. |

## 4. New dependencies

None is planned. CSV is written by our own code (as in Phases 4 and 5), the zip writer exists, signatures use
Node's own crypto, and reports are SQL over tables that exist. If a charting library is wanted later (P6-Q6), its
licence is recorded in `docs/dependencies.md` before it is added.

## 5. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| P6-Q1 | How long is the warranty, and from when? | What the handover pack says, in your words; the system only needs a start day (the handover day) and a number of months per project, 12 unless you type another. |
| P6-Q2 | Who sees and handles service tickets? | The project manager and the site supervisor handle them; sales and accounts read them; the owner does everything. A new permission pair `service.read` / `service.write`. |
| P6-Q3 | What does an AMC cover and what does it cost? | Nothing is assumed: an AMC has a period, a free-text scope, a number of visits a year and an amount you type; its invoice is an ordinary invoice of Phase 4. |
| P6-Q4 | What does a referrer get? | Nothing by itself. Who referred whom is recorded, and a note of what you gave. |
| P6-Q5 | How is the client asked for a score? | Staff press "ask for feedback" after handover; the link goes by WhatsApp click-to-chat or e-mail, is good for 30 days and for one answer. Nothing is sent by itself. |
| P6-Q6 | Tables or charts in reports? | Tables with simple bars, drawn by us. No charting library. |
| P6-Q7 | CSV or XLSX? | CSV only. |
| P6-Q8 | What may a program do with an API key? | Read leads, clients, projects, quotes and invoices; add leads. Nothing else is written from outside in v1. A key belongs to the workspace, has a name, and can be withdrawn at any time. |
| P6-Q9 | How does a program prove who it is? | A key in the `Authorization` header. Keys are shown once and kept only as a hash. No OAuth. |
| P6-Q10 | How many calls may a key make? | 60 a minute and 10,000 a day per key, both settings of the workspace's plan; beyond that the answer says when to try again. |
| P6-Q11 | Which events have webhooks? | Lead created, lead won or lost, quote accepted, contract signed, invoice issued, invoice paid, project handed over. |
| P6-Q12 | How hard does a webhook try? | Six tries over about a day, each later than the last; then it stops and the page says so. An address that fails for a week is switched off and the owner is told. |
| P6-Q13 | What is "designer utilisation"? | The number of open designs and of projects each designer is on, per week. Hours are not tracked anywhere, so no percentage of time is claimed. |
| P6-Q14 | How is a workspace billed for its subscription? | By you, with an ordinary invoice of Phase 4 raised in the platform's own workspace against the workspace as a client. No automatic charging, no payment gateway. |

## 6. What I need from you during the phase

- Nothing for S1 to S10.
- The review site's address, if you want "ask for a review" (S4).
- For S11: what a subscription costs and what it includes (plans), or the invoices are typed by hand.
- Deploys, as before.

## 7. Risks

- **Reports must agree with the screens.** A figure that differs from the invoice list or the pipeline board is
  worse than no report. Every report is tested against the same data the screens use, and money is added up by
  the database from the amounts that were kept, never recomputed.
- **The public API is open to the internet.** Keys as hashes, per-key rate limits, the workspace fixed by the key
  (never by anything the caller sends), and the same row-level security as every other request. Tested as a
  security feature.
- **Webhooks call addresses a person typed.** Only `https` addresses, no private or loopback addresses, a short
  timeout, and no following of redirects, so that the worker cannot be pointed at our own network.
- **Feedback links are open to anyone who has them.** Signed, expiring, one answer each; they show the project's
  name and nothing else.
- **GitHub Actions minutes.** The free allowance for October was used up on 2026-10-10. Until the count starts
  again, or the self-hosted runner is switched on, work is checked on the development machine only.

## 8. Progress log

- 2026-10-10: plan written. No code yet.
