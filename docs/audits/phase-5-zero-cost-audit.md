# Phase 5 zero-cost audit

Method: the audit prompt in `PROMPTS.md`, applied to the branch `feat/phase-1-s1-design-system` on 2026-10-10 (commit
`821645c` plus the Phase 5 exit work). Sources: `docs/dependencies.md`, the lockfile, the compose files, the rule
guards, and the job times of every GitHub Actions run this month.

## 1. Dependencies and services added in Phase 5

**None.** The lockfile and `docs/dependencies.md` are as Phase 4 left them (610 packages, the last one added was
the QR code library of Phase 4).

| What | How it is done | Cost |
| --- | --- | --- |
| What a job needs, what an order comes to, comparing vendors' answers, what stock is worth (`packages/calc`) | our own code, exact decimals, no dependency | 0 |
| The schedule's dates (working days, holidays, dependencies) and the Gantt chart | our own code in `packages/calc`; the chart is a table drawn by us | 0 |
| The cut list: reading and writing CSV, adding up per board | our own code | 0 |
| Purchase order and handover PDFs | the printer, the fonts and the object store of Phase 2 | 0 |
| The handover zip | our own code (files are stored, not compressed again) | 0 |
| Site photos | made smaller by the browser itself; kept in the workspace's own SeaweedFS | 0 |
| The page for the phone without a signal | what every browser has built in: a service worker, the browser's own store (IndexedDB) and cache, and a web app manifest. No library (the plan allowed `idb`; it was not needed) | 0 |

External services reached by Phase 5 code: **none**. The program does not write to vendors (a request for prices
is recorded, not sent; P5-Q23), there is no supplier portal, no barcode service and no map or routing call. So
there is no free-tier quota to meter and nothing to fall back from.

No AI provider, model or AI library was added in Phase 5, and `config/ai-models.allowlist.json` was not touched.
Material quantities, purchase amounts, tax, stock and schedule dates are plain rules in `packages/calc`
(CLAUDE.md: "Never use AI for pricing, BOQ, tax, validation or payment schedules").

## 2. Free-tier limits and current use

| Resource | Limit | Use now | Guard |
| --- | --- | --- | --- |
| GitHub Actions minutes (hosted) | 2,000 a month | about 1,770 minutes from 1 to 10 October: CI about 1,215, end-to-end about 525, the rest 30; worked out from the job times of all 188 runs, each job rounded up to the minute | infrastructure proofs run on a feature branch only when infrastructure changes; end-to-end stays manual; pushes are batched (two or three slices to a push) |
| Brevo e-mail, OpenStreetMap tiles | as in the Phase 1 audit | 0 (still off on the live site) | unchanged; the two new notices (a payment that falls due on dispatch, and on a finished task) use the same e-mail path and the same per-person choices |
| R2, Cloudflare for SaaS, Oracle Always Free | as in the Phase 0 audit | unchanged | unchanged |
| Node A memory | about 23 GiB free (shared with other applications) | no new container and no new job on a timer | `mem_limit` in `infra/compose/node-a/app.yml`, unchanged |
| Node A disk | 1.9 TB | a site photo is made smaller before it is sent (2,000 pixels on the longest side, a few hundred KB) and is at most 10 MB; at most 20 photos to a site day and 10 to a snag. A site with 20 photos every working day comes to about 2 GB a year | upload limits in `packages/config/src/attachments.ts` and `packages/config/src/site.ts` |
| The phone's own storage | set by the browser (usually hundreds of MB) | the day's pack is a few KB; a waiting photo is kept until it is sent, then removed | at most 10 projects to a pack; if the browser cannot keep things (a private window), the page says so and nothing is lost silently |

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

Phase 5 added no fixed address to application code. The service worker acts only for the site it was loaded
from, and the address that takes the phone's entries refuses a request that does not come from the site's own
pages.

## 4. Found by this audit and fixed during the phase

1. **A log written again without a signal would have lost its photos.** The rewritten log went to the end of
   the queue, behind its photos, and the server refuses a photo for a day that has no log yet. A rewritten
   entry now keeps its place.
2. **An entry changed while it was on its way could be dropped.** When the send finished, the newer text was
   removed with the old. An entry is now only removed if it is still what was sent.
3. **On a phone two people use, one person's entries could have been sent under the other's sign-in.** What
   the phone keeps now belongs to one person in one workspace, and signing out throws the kept page away.
4. **A page kept on the phone could have put old data over newer.** Opened without a signal, the page is an old
   copy; what the phone heard from the server since then now wins.
5. **The page said "Everything is sent" when an entry had been refused.** It now says how many were refused,
   and lets them be removed.
6. **The schedule counted a day twice** when a task ended on a day that is not worked. Fixed in the engine with
   a test (`packages/calc/test/plan.test.ts`).
7. **A draft purchase order made from a request for prices could not be deleted.** Deleting it now frees the
   answer it was made from.
8. **Reading the schedule and the site pages was refused for sales and estimators**, who do see projects. They
   now read both, for the projects they are on.

## 5. Decisions and risks that need you

1. **Recipes and vendors are yours to fill in (P5-Q1).** Without recipes a project's Materials page is empty.
   Send the list of what one unit of each item uses, and your vendors with their prices, or type them in.
2. **An accountant's look at purchases (P5-Q5, P5-Q6).** The tax shown on a purchase order (in your state,
   another state, no tax), and that vendor bills and payments to vendors stay in your accounts program.
3. **Nothing of Phases 2, 4 and 5 is on the live site yet.** It is still on the tag `6814589`. After the
   Tailscale sign-in (`ssh hn@ai true`, open the link): build, deploy with `~/designos/deploy.sh <sha>`, and
   merge to `main`.
4. **The object store on Node A must be started again, once, with its keys** (from the Phase 2 audit; still
   open). Until then no PDF, no photo and no attached file works on the live site: `docs/runbooks/quote-pdf.md`.
5. **Backups before real data** (onboarding, section 6), then Node B. Site photos are records you may need at
   a handover or in a dispute.
6. **The phone page needs HTTPS**, which the live site has. On the laptop it works on `localhost`. It has been
   tested in Chromium only; try it once on the phones your site team uses (Chrome on Android, Safari on an
   iPhone) before relying on it. Safari may empty what a site keeps after about a week without a visit (a
   page added to the home screen is spared), so entries should not be left unsent for long.
7. **Actions minutes for October are used up (since 2026-10-10, 14:00 UTC).** GitHub starts no more jobs on
   this repository until 1 November: every run ends at once with a billing note, which says nothing about the
   code. The last commit that passed CI and the browser tests is `90cf659`. The estimate above (about 230 minutes
   left) was about 30 minutes too generous: GitHub's own count runs ahead of one made from job times. Nothing
   needs paying. The free ways on: wait for 1 November; switch on the self-hosted runner on Node A
   (`NODE_A_RUNNER`); or run the browser tests on the Mac with Docker Desktop (`bash infra/scripts/e2e.sh`).
8. **Defaults to confirm**, all in `docs/plans/phase-5.md` section 5: P5-Q1 to P5-Q38. The ones that change
   what people see most: who may approve an order and above what amount (P5-Q3), the factory's role (P5-Q24),
   the starter schedule (P5-Q27), what the handover pack holds (P5-Q35), and what the phone keeps (P5-Q36).
9. **Not built in Phase 5, as the plan says:** video on the site log (P5-Q13: photos only), writing to vendors
   from the program (P5-Q23), a cut list worked out from drawn modules (needs Phase 3), and payroll.
10. **Tamil and Arabic wording** of the new screens and documents is machine-drafted and needs a native read
    (Q42), the buying and site words above all (goods received, snag, handover).
