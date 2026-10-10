# Phase 2 zero-cost audit

Method: the audit prompt in `PROMPTS.md`, applied to the branch `feat/phase-1-s1-design-system` on 2026-10-10 (commit
`4733602` plus the Phase 2 exit work). Sources: `docs/dependencies.md`, the lockfile, the compose files, the rule
guards, and the job times of every GitHub Actions run this month.

## 1. Dependencies and services added in Phase 2

Every item is free for commercial use. Versions and licences are in `docs/dependencies.md`.

| What | Items | Licence | Cost |
| --- | --- | --- | --- |
| The pricing engine (`packages/calc`) | none: exact arithmetic, tax, rounding, schedules and warnings are our own code with no dependency at all | n/a | 0 |
| Amount in words | n2words (Arabic); the English and Indian wording is our own code | MIT | 0 |
| Quote PDF: layout | react-dom (server rendering only), with React as already used by the web app | MIT | 0 |
| Quote PDF: fonts | Noto Sans, Noto Sans Tamil, Noto Sans Arabic, Noto Sans Devanagari, from the `@fontsource` packages, embedded in each document | OFL-1.1 | 0 |
| Quote PDF: printing | playwright-core with Chromium's headless shell, inside the worker | Apache-2.0 (Chromium BSD-3) | 0 |
| Object store client | aws4fetch (request signing for the self-hosted SeaweedFS) | MIT | 0 |
| Development only | unpdf (reads the text back out of a PDF in tests) | MIT | 0 |

The image library `sharp`, pencilled in for Phase 2, was not added: a logo is checked by its first bytes and stored
as it is, which needs no native dependency.

External services reached by Phase 2 code: **none**. A quote is priced by code that runs in the app and in the
browser; a PDF is printed by a browser that runs inside the worker with its network switched off, with fonts that
travel inside the document; files are kept in the workspace's own SeaweedFS on the private network. Nothing in
Phase 2 calls out, so there is no free-tier quota to meter and nothing to fall back from.

No AI provider, model or AI library was added in Phase 2. Pricing, tax, rounding, payment schedules, the amount in
words and the warnings are plain rules in `packages/calc` (CLAUDE.md: "Never use AI for pricing, BOQ, tax, validation
or payment schedules").

## 2. Free-tier limits and current use

| Resource | Limit | Use now | Guard |
| --- | --- | --- | --- |
| GitHub Actions minutes (hosted) | 2,000 a month | about 1,140 minutes from 1 to 10 October, plus the runs of the last push (about 45): CI about 835, end-to-end about 280, the rest 30; worked out from the job times of all 148 runs | infrastructure proofs run on a feature branch only when infrastructure changes; end-to-end stays manual; pushes are batched |
| Brevo e-mail, OpenStreetMap tiles | as in the Phase 1 audit | 0 (still off on the live site) | unchanged |
| R2, Cloudflare for SaaS, Oracle Always Free | as in the Phase 0 audit | unchanged | unchanged |
| Node A memory | about 23 GiB free (shared with other applications) | the worker's limit went from 768 MB to 1 GB for the PDF browser, which starts with the first PDF and prints two at a time | `mem_limit` in `infra/compose/node-a/app.yml` |
| Node A disk | 1.9 TB | the worker image is about 300 MB larger (Chromium's headless shell); a quote PDF is 30 to 70 KB | old PDFs of a version are removed when a newer one is printed |

## 3. Hardcoded hostnames and direct AI calls

Run on this commit:

```
bash tooling/run-guards.sh
== check-allowlist       allow-list check ok
== scan-model-ids        model-id scan ok
== scan-ai-imports       ai-import scan ok
== check-langsmith       langsmith check ok
== check-hostnames       hostname check ok
== check-licences        licence check ok (609 packages)
== check-cross-arch-sql  cross-architecture sql check ok
== gitleaks              no leaks found
```

The hostname guard did its job in this phase: it refused the website address from Blacker's reference estimate when
it was written into the seeded letterhead. The address and the e-mail are now left for Blacker to type on the
Letterhead screen. Phase 2 added no fixed address to application code.

## 4. Found by this audit and fixed during the phase

1. **A check ran the whole repository through the linter a second time** and ran out of memory once the quote code
   was added. Each package lints itself; the second pass now covers only the three files outside the packages.
   About a minute and a half of Actions time is saved on every push.
2. **A smoke check failed on timing, not on a fault** (`docker logs | grep -q` under `pipefail`). Fixed; the same
   check now also proves that the worker image prints a PDF on a read-only file system.
3. **The language switcher went back to the wrong page** after moving inside the app (it predates this phase). Fixed
   and covered by an end-to-end test.
4. **A seeded user was a manager where a test assumed otherwise**; the approval story is now tested with an author
   whose limit is the ordinary one.

## 5. Decisions and risks that need you

1. **The object store on Node A must be started again, once, with its keys.** Until this phase nothing used it,
   and it ran without access keys. The compose file now gives it the keys the app signs with (the ones already in
   the env file), and a real-store test in CI proves that the app's requests are accepted and others refused. The
   container that is running on Node A predates this, so PDFs will fail there until it is made again:
   `docs/runbooks/quote-pdf.md`, "The object store's keys". It is one command, touches only SeaweedFS, and is
   yours to run.
2. **Actions minutes for the rest of October.** About 815 minutes are left: roughly 20 pushes with an end-to-end
   run each. The lasting fix is still the self-hosted runner on Node A (`NODE_A_RUNNER`), where minutes are free.
3. **Nothing of Phase 2 is on the live site yet.** It is still on the tag `6814589`. Images cannot be built on
   Node A until you approve the Tailscale sign-in (`ssh hn@ai true`, open the link). After that: build, deploy with
   `~/designos/deploy.sh <sha>`, and merge to `main` so that the compose changes (worker memory) apply.
4. **Defaults to confirm**, all in `docs/plans/phase-2.md` section 5 and its log: rounding to the rupee (P2-Q2),
   the tax block under the total (P2-Q3), discount limits 5% and 15% (P2-Q4), margin limits (P2-Q5), quote numbers
   (P2-Q6), 15 days of validity (P2-Q7), Blacker's catalogue and rates (P2-Q8), the words that make a term clash
   with a line (P2-Q9), 60 / 30 / 10 (P2-Q10), and the letterhead colours (Q15).
5. **Tamil and Arabic wording** of the new screens and of the PDF is machine-drafted and needs a native read (Q42).
   The column letters for width, height and depth in particular are a guess.
