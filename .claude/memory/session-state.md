# Session state — 2026-10-10 (late)

## Where we are
DesignOS is LIVE at `https://designos.ruthranraghavan.com` on Node A, still on tag `6814589` (S1 only). Everything since is on the branch `feat/phase-1-s1-design-system` (pushed, not merged to `main`).

- **Phase 1 is complete**: CI and E2E green at `26bb143`. S1 design system, S2 leads, S3 pipeline, S4 activities and follow-ups, S5 duplicates/assignment/score/sources, S6 lead capture, S7 clients, S8 projects and conversion, S9 notifications (in-app, e-mail, web push, preferences, WhatsApp click-to-chat with templates), S10 exit (`docs/audits/phase-1-zero-cost-audit.md`, `docs/demo/phase-1-demo.md`).
- **Phase 2 (catalogue, estimation, quote PDF) is in progress.** Plan with defaults and questions P2-Q1 to P2-Q10: `docs/plans/phase-2.md` (its progress log is the detailed record).
  - S1 to S3 done and pushed (`5425b64`): `packages/calc`, pure and without dependencies: exact decimals, money, measures, the five line kinds, discounts, tax (GST, UAE VAT, others beta), rounding, payment schedules, warnings; amount in words in `@designos/i18n/words`. The reference estimate is the fixture `packages/calc/test/fixtures/blacker-216-4.ts` (totals, words, 60/30/10, every PRD 12.1 warning) with the UAE variant `UAE_216_4`.
  - S4 catalogue and rate card done: tables `catalog_items`, `price_lists`, `price_list_items`; `CatalogController`; screens under Catalogue; permissions `catalog.read` / `catalog.manage`; Blacker's starter catalogue in the seed (`packages/db/src/seed-catalogue.ts`); dev user `estimator@blacker.example`. Check `git log` and the runs for whether its CI and E2E are green.
  - S4 is green (CI and E2E at `118ee4a`).
  - S5 quotes data and API done (`d8c823b`): tables `quotes`, `quote_versions`, `quote_sections`, `quote_lines`; `packages/config/src/quotes.ts` (content schema); `packages/db/src/quotes.ts`; `apps/api/src/quotes/` (`quote-model.ts` is the pure mapping between what is typed, what is stored and the engine). Its CI run failed only because the root `eslint .` ran out of memory; fixed in the S6 commit (see gotchas.md).
  - S6 quote builder done and green (CI and E2E at `7995e68`): Quotes card on the project page, `/t/<slug>/quotes/<id>` with the builder (`apps/web/src/components/quote-editor.tsx`, client component) while the version is a draft and the document (`quote-document.tsx`) otherwise; live totals and warnings from `@designos/calc` in the browser through `apps/web/src/lib/quote-calc.ts`; catalogue picker (`searchCatalogue` in `quote-actions.ts`); E2E spec `apps/web/e2e/phase2-quotes.spec.ts`.
  - S7 versions and approval done in code (check `git log` and `gh run list` for whether it is pushed and green): migrations `0023_quote_lifecycle.sql` and `0024_quote_notifications.sql`; lifecycle rules and discount limits in `packages/config/src/quotes.ts`; steps, new versions, discard, compare and `quote-settings` in `QuotesController`; `apps/api/src/quotes/quote-diff.ts`; worker job `quote-expiry`; screens `quote-steps.tsx`, the quote page (versions, history), `quotes/[id]/compare`, `settings/quotes`; notification kinds `quote_approval_requested` and `quote_decided`.
  - S6b quote templates done in code (check `git log` / `gh run list`): a draft may hold unfinished lines (`incomplete: "blank"` in `packages/calc`, ADR-0004 addendum); `quote_templates` (migration `0025`), `packages/db/src/quote-templates.ts`, reference estimate as seed content in `packages/db/src/seed-reference.ts` (Blacker's starter template "Apartment interiors (3 BHK)"), template endpoints in `QuotesController`, page `catalog/quote-templates`, E2E `phase2-quote-templates.spec.ts`.
  - S8 quote PDF done in code (check `git log` / `gh run list`): `packages/pdf-templates` (React to one HTML page, fonts embedded), `packages/integrations/storage` (SeaweedFS S3 + memory), migration `0026_quote_documents.sql`, PDF endpoints in `QuotesController`, `apps/api/src/letterhead/`, worker job `quote-pdf` with `apps/worker/src/pdf-printer.ts` (Playwright Chromium) and `pdf-selftest.ts`, screens `quote-pdf.tsx` and `settings/letterhead`, Chromium in the worker image.
  - Next: **S9 exit** (seeded Blacker quote that raises every PRD 12.1 warning, E2E for both workspaces including the UAE re-pricing, visual check of the PDF against the reference, zero-cost audit, demo script, docs). Then Phase 3, which first needs the owner on Q32 and the AI model choices.

## Standing instruction from the owner (2026-10-09)
"Build all the remaining phases and do not stop." So: no stop for plan approval. Write each phase plan with defaults, record decisions and open questions in `docs/plans/phase-N.md`, and keep going slice by slice. Still pause for: deploys (owner runs the command), accounts only the owner can create (Brevo, Oracle, Groq, AI Studio), AI model choices (Rule 3) and Q32 before Phase 3 planning, and anything irreversible.

## How to work here
- **Deploy:** push the branch; on Node A `git -C ~/designos/repo fetch`, `git worktree add --detach ~/designos/build-<sha> <sha>`, build the three images with BuildKit (`DOCKER_BUILDKIT=1 docker build -f infra/docker/Dockerfile --target <api|worker|web> -t 127.0.0.1:5000/designos-<t>:<sha> .`), log to `~/designos/build-<sha>.log` (Claude may do this); the owner runs `ssh hn@ai '~/designos/deploy.sh <sha>'` (migrations, health gate, automatic rollback). Claude is blocked from starting containers on Node A and from `tofu apply`.
- **The running compose file is `~/designos/repo` at `main`**, not the build worktree. Changes to `infra/compose/node-a/app.yml` (the `MAP_TILES_*`, `EMAIL_*`, `SMTP_*`, `PUSH_*`, `VAPID_*` lines) reach production only after the branch is merged to `main` and that checkout is pulled. Until then maps, e-mail and push are off on the live site, which is the safe default.
- **Settings on Node A** live in `~/designos/secrets/prod.sops.env` (dotenv, sops); `~/designos/dc.sh` decrypts it for compose. The owner edits it with `sops --input-type dotenv --output-type dotenv <file>`. An empty setting reads as "not set".
- **Actions minutes are tight** (about 930 of 2,000 used by 2026-10-10). Batch work into few pushes; run E2E (`gh workflow run e2e.yml --ref <branch>`) only for a push that changes screens or the running services. On a feature branch CI skips the infrastructure proofs unless `infra/`, `.github/`, `tooling/` or `docs/dependencies.md` changed.
- **CI failing in every job with "toomanyrequests"** is Docker Hub's pull limit on GitHub's shared runners, not the code: `gh run rerun <id> --failed`.
- **Tests locally:** scratch PostgreSQL 14 on port 55432 (see gotchas.md) for `@designos/db`, the API and the worker's database-only suites (`reminders`, `lead-import`, `notification-emails`, `notification-pushes`); unit tests, typecheck, lint, `pnpm --filter @designos/web run build`. No Valkey or Keycloak locally, so `readyz`, `apps/worker/test-int/worker.test.ts` and E2E run only in CI. On a failure, `gh run download <id>` gives the screenshot and page snapshot.
- **Hook:** `.claude/hooks/lint-and-commit.sh` commits each file changed with Edit/Write on its own. Stay on the feature branch and squash into conventional commits before pushing (`git reset --soft <base>`). Commit bodies: lines of 100 characters at most.
- **Owner:** wants simple words, one step per message, exact commands; never paste secrets in chat; uses the Mac Passwords app.

## Next steps
1. **Owner:** approve the Tailscale sign-in for Node A (`ssh hn@ai true`, open the link it prints). Until then no images can be built there. Images exist for `845f23b` and older; none yet for `784c8b0`, `848f264` or later.
2. **Owner:** deploy the newest green tag with `ssh hn@ai '~/designos/deploy.sh <sha>'` and walk through `docs/demo/phase-1-demo.md`. Merging the branch to `main` is what switches maps on and lets e-mail and push be configured.
3. **Owner, when convenient:** Brevo account (`docs/runbooks/email.md`), web push keys (`docs/runbooks/web-push.md`), answers to Q46 to Q53, the two licence decisions in the Phase 1 audit, a native review of the Tamil and Arabic wording (Q42).
4. **Phase 2**: carry on from S4 (see "Where we are"). Every figure on a screen or a PDF must come from `packages/calc`; never compute money in the API or the web app. S1 part 2 of Phase 1 (workspace accent colour) still waits for Blacker's brand colour (Q15).
5. Before real data goes in: backups (onboarding Section 6), then Node B and monitoring.

## Open items
- SeaweedFS on Node A must be recreated once with its keys before a version with PDFs is deployed (`data.yml` now sets `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` from the env file; the running container predates that, and the app's signed requests get 403 from a gateway without matching keys). Owner step: `docs/runbooks/quote-pdf.md`, "The object store's keys".
- The worker image now includes Chromium (about 300 MB more) and `app.yml` gives the worker 1 GB; the compose change reaches production only after `main` is updated on Node A.
- Phase 2 questions with defaults in force: P2-Q1 (UAE test definition) to P2-Q10 (payment schedule templates), in `docs/plans/phase-2.md` section 5.
- Questions for the owner: Q46 working hours, Q47 holidays, Q48 reminder lead time, Q49 score weights, Q50 e-mail sender and limits, Q51 who is told about an unanswered lead, Q52 WhatsApp templates, Q53 web push contact address. All in `docs/open-questions.md`.
- Tunnel secret exposed in chat; rotation deferred by the owner (TODO in `infra/tofu/cloudflare/main.tf`).
- Keycloak admin console is publicly reachable; restrict it (Cloudflare Access) before real users.
- Demo data in production: seeded Blacker and test workspaces, `admin@blacker.example` without MFA.
- `deploy.yml` uses the classic Docker builder but the Dockerfile needs BuildKit.
- OpenTofu state lives at `~/designos-keys/tofu/cloudflare.tfstate` on the Mac (not backed up yet); the fallback origin was added in the dashboard and is not in state.
- Tamil and Arabic strings, including the built-in WhatsApp templates and the e-mail wording, are machine-drafted and need review (Q42).
- A CSV import does not notify each new owner per lead (it would bury the inbox); a single "N leads were given to you" summary could be added if the owner wants it.

## Don't redo
- Do not regenerate `~/designos/secrets/prod.sops.env` on Node A: the database was initialised with those passwords.
- Do not run `infra/scripts/harden-node.sh` on Node A (shared with live apps).
- Do not push many commits in a row: CI cancels the previous run on the same ref, and Actions minutes are limited.
- Do not start an E2E run before checking that the push went through (a rejected commit message leaves nothing to push).
- Do not add `sentry` (the Sentry command-line tool) back, and do not loosen `tooling/check-licences.sh` to make a new dependency pass.
