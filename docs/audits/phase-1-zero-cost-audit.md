# Phase 1 zero-cost audit

Method: the audit prompt in `PROMPTS.md`, applied to the branch `feat/phase-1-s1-design-system` on 2026-10-10 (commit
`848f264` plus the fixes listed in section 4). Sources: `docs/dependencies.md`, the lockfile, the compose files, the
rule guards, and the job times of every GitHub Actions run this month.

## 1. Dependencies and services added in Phase 1

Every item is free for commercial use. Versions and licences are in `docs/dependencies.md`.

| What | Items | Licence | Cost |
| --- | --- | --- | --- |
| Screens | lucide-react (icons), Leaflet (maps) | ISC, BSD-2-Clause | 0 |
| Leads | libphonenumber-js (phone numbers), Papa Parse (CSV import) | MIT | 0 |
| Jobs | BullMQ in the API (to hand imports to the worker) | MIT | 0 |
| E-mail | nodemailer | MIT-0 | 0 |
| Web push | web-push | MPL-2.0 (used unmodified) | 0 |
| Development only | type packages for Leaflet, Papa Parse and web-push | MIT | 0 |

External services reached by Phase 1 code. Each sits behind an adapter with a mock and a fallback, and each is **off
on the live site** until the owner switches it on.

| Service | Used for | Adapter | Limit and how it is kept | Fallback |
| --- | --- | --- | --- | --- |
| OpenStreetMap tile server | the map on a site visit | `packages/integrations/maps`; tiles are fetched by the API, cached for a week | 3,000 tiles per workspace per day in `QuotaCounter`, admins told at 80% | address text and coordinates |
| Brevo free SMTP relay | notification e-mails | `packages/integrations/email` | 300 a day for the installation, 100 a day per workspace, both in `QuotaCounter`; admins told at 80% | a fallback mailbox (100 a day), then the in-app inbox |
| Browser push services (Google, Mozilla, Apple, Microsoft) | web push | `packages/integrations/push` | free, no published quota; nothing to meter | the in-app inbox |
| WhatsApp (`wa.me` links) | click-to-chat | none needed: the link opens in the staff member's own browser; the server never calls WhatsApp | none | the chat can be logged by hand |

No AI provider, model or AI library was added in Phase 1. Lead scoring is rule-based and runs in SQL.

## 2. Free-tier limits and current use

| Resource | Limit | Use now | Guard |
| --- | --- | --- | --- |
| GitHub Actions minutes (hosted) | 2,000 a month | about 930 minutes from 1 to 10 October (CI about 675, end-to-end about 230, the rest 30), worked out from the job times of all 134 runs | see section 4: this was on course to run out before the end of the month |
| Brevo e-mail | 300 a day | 0 (no account yet, e-mail is off) | counters in `QuotaCounter`; the worker stops at the limit |
| OpenStreetMap tiles | "heavy use" is not allowed by the usage policy | 0 on the live site (maps reach production with the merge to `main`) | 3,000 a day per workspace, cached for a week |
| R2, Cloudflare for SaaS, Oracle Always Free | as in the Phase 0 audit | unchanged | unchanged |

## 3. Hardcoded hostnames and direct AI calls

Run on this commit:

```
bash tooling/run-guards.sh
== check-allowlist       allow-list check ok
== scan-model-ids        model-id scan ok (604 files)
== scan-ai-imports       ai-import scan ok
== check-langsmith       langsmith check ok
== check-hostnames       hostname check ok
== check-licences        licence check ok (605 packages)
== check-cross-arch-sql  cross-architecture sql check ok
== gitleaks              no leaks found
```

The only fixed addresses in application code are other people's services, reached through an adapter or opened by the
user's own browser: the OpenStreetMap tile address (in the compose file, replaceable), `wa.me` (the click-to-chat
address) and the host names of the four browser push services (an allow-list, replaceable with `PUSH_ALLOWED_HOSTS`).
The app's own host names all come from configuration.

## 4. Found by this audit and fixed

1. **The licence guard was looking at a third of the packages.** It listed the root package's dependencies only (212
   packages), not those of the apps and packages (605 in all), so a licence problem in an app's dependency would have
   passed. It now checks every workspace package, fails if the listing does not include the apps' own dependencies,
   understands "A and B" licence expressions (every part must be allowed), and has self-tests with good and bad
   listings.
2. **One package under a licence that is not open source was installed.** The Sentry command-line tool
   (`sentry` 0.45.0, Functional Source License) came in through `@sentry/node`, which is used only as the client for
   self-hosted GlitchTip. The tool itself was never used. It is now left out of the install with an override in
   `pnpm-workspace.yaml`; error reporting still loads and its tests pass.
3. **One open-source licence was not on the allow-list.** `elkjs` (EPL-2.0), a diagram library that the Prisma
   command-line tool brings along for Prisma Studio. EPL-2.0 is approved by the Open Source Initiative, allows
   commercial use, and only asks that changes to the library's own files are shared; the library is not changed and
   not used at run time. It is now on the allow-list, recorded in `docs/dependencies.md`.
4. **GitHub Actions minutes were being used too fast.** A push cost about 22 minutes of CI, a third of it for the
   infrastructure proofs (OpenTofu, compose, replication, backup, failover), which do not depend on application code.
   On a feature branch they now run only when a push touches infrastructure, workflows, the guards or the pinned
   versions; they always run on `main` and on pull requests. A push now costs about 14 minutes of CI. The end-to-end
   run (about 15 minutes) stays manual on feature branches.
5. **Lists could skip rows** (found while building the inbox, not a cost matter but worth recording): "show more" on
   leads, clients, projects and the audit log lost rows saved in the same instant. Fixed with a test.

## 5. Decisions and risks that need you

1. **Confirm the two licence decisions in section 4** (leaving out the Sentry command-line tool; allowing EPL-2.0 for
   `elkjs`). If you would rather not have EPL-2.0 on the list, say so and I will look for a way to leave that library
   out as well.
2. **Actions minutes for the rest of October.** About 1,070 minutes are left. At 14 minutes of CI plus 15 of
   end-to-end per push that is about 35 pushes. I will push less often and batch more into each push. The lasting
   fix is the self-hosted runner on Node A, which is already written and waits for the repository variable
   `NODE_A_RUNNER`: minutes on a self-hosted runner are free.
3. **Brevo account, web push keys** (Q50, Q53): e-mail and web push are built and tested but off until you create
   them. Steps: `docs/runbooks/email.md`, `docs/runbooks/web-push.md`. Nothing else depends on them.
4. **OpenStreetMap's tile server is a shared public service.** It is fine for a pilot (cached, capped, with
   attribution). If map use grows, the tile address can be pointed at a self-hosted tile server without code changes.
5. **Maps, e-mail and push settings reach the live containers only after the branch is merged to `main`**, because
   the compose file on Node A is read from the `main` checkout.
6. **The link to Node A asks for a new Tailscale sign-in** (since 2026-10-10). Until you approve it I cannot build
   images there. Run `ssh hn@ai true` on your Mac and open the link it prints.
