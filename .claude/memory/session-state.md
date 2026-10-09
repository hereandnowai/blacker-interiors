# Session state — 2026-10-10

## Where we are
DesignOS is LIVE at `https://designos.ruthranraghavan.com` on Node A, still on tag `6814589` (S1 only). Phase 1 continues on the branch `feat/phase-1-s1-design-system` (pushed, not merged to `main`).

- **S1 design system and app shell:** live.
- **S2 leads, S3 pipeline:** built, green; images `9365cb1` on Node A, never deployed.
- **S4 activities and follow-ups:** built in three parts and pushed as `9b793ae`; CI and E2E green.
  - Part 1: activities and follow-ups on the lead (one timeline with the stage changes), "My day" on the dashboard.
  - Part 2: first-response timer in working hours, Settings > Working hours, worker job `crm-reminders` every minute.
  - Part 3: map for site visits (Leaflet; tiles through `packages/integrations/maps` and the API, cached and metered).
- **S5 duplicates, assignment, score, sources:** built in three parts and pushed as `60973b6`; CI and E2E green.
  - Duplicate warning on the lead page and "Merge into this lead"; Settings > Lead assignment (rules, then round robin);
    rule-based score (worked out in SQL, sortable) with Settings > Lead score; Leads > Sources (monthly cost per source).
- **S6 lead capture:** built in two parts and pushed as `d2c38bd`; CI and E2E green.
  - Public enquiry form at `/enquiry/<workspace>` (off until switched on under Settings > Enquiry form; proof-of-work captcha, rate limit, embeddable only on the websites the workspace lists); CSV import under Leads > Import (preview, worker job `lead-import`, report of rows with problems).
- **S7 clients:** built and pushed as `694ba63`; CI and E2E green. Clients (person or company) with contacts and properties; new permissions `clients.*`.
- Not built: S7 clients, S8 projects and conversion, S9 notifications, S10 exit. Phases 2 to 6 not started.

## Standing instruction from the owner (2026-10-09)
"Build all the remaining phases and do not stop." So: no stop for plan approval. Write each phase plan with defaults, record decisions and open questions in `docs/plans/phase-N.md`, and keep going slice by slice. Still pause for: deploys (owner runs the command), accounts only the owner can create (Brevo, Oracle, Groq, AI Studio), AI model choices (Rule 3) and Q32 before Phase 3 planning, and anything irreversible.

## How to work here
- **Deploy:** push the branch; on Node A `git -C ~/designos/repo fetch`, `git worktree add --detach ~/designos/build-<sha> <sha>`, build the three images with BuildKit (`DOCKER_BUILDKIT=1 docker build -f infra/docker/Dockerfile --target <api|worker|web> -t 127.0.0.1:5000/designos-<t>:<sha> .`), log to `~/designos/build-<sha>.log` (Claude may do this); the owner runs `ssh hn@ai '~/designos/deploy.sh <sha>'` (migrations, health gate, automatic rollback). Claude is blocked from starting containers on Node A and from `tofu apply`.
- **The running compose file is `~/designos/repo` at `main`**, not the build worktree. Changes to `infra/compose/node-a/app.yml` (for example the `MAP_TILES_*` lines) reach production only after the branch is merged to `main` and that checkout is pulled. Until then maps are off on the live site (address text and coordinates only), which is the safe default.
- **CI failing in every job with "toomanyrequests"** is Docker Hub's pull limit on GitHub's shared runners, not the code: `gh run rerun <id> --failed` once it has passed.
- **The dev and E2E stack starts the worker too** (`infra/scripts/dev-run.sh`), so end-to-end tests can cover queued jobs.
- **Tests locally:** scratch PostgreSQL 14 on port 55432 (see gotchas.md) for `@designos/db`, API and `apps/worker/test-int/reminders.test.ts`; unit tests, typecheck, lint, `next build`. No Valkey or Keycloak locally, so `readyz`, the queue tests and E2E run only in CI: `gh workflow run e2e.yml --ref <branch>` (automatic only on `main`). On a failure, `gh run download <id>` gives the screenshot and page snapshot.
- **Hook:** `.claude/hooks/lint-and-commit.sh` commits each file changed with Edit/Write on its own. Stay on the feature branch and squash into conventional commits before pushing (`git reset --soft <base>`). Commit bodies: lines of 100 characters at most.
- **Owner:** wants simple words, one step per message, exact commands; never paste secrets in chat; uses the Mac Passwords app.

## Next steps
1. Owner deploys the newest green tag (`694ba63`; images for it, `d2c38bd`, `60973b6` and `9b793ae` are on Node A) and looks at Leads: list, board, a lead's activity, My day, Sources, Import, and Settings (Working hours, Lead assignment, Lead score, Enquiry form, Pipeline).
2. S8 projects and "Convert" (a won lead becomes a client, a property and a project), the Phase 1 exit criterion.
3. Then S9 notifications and S10 exit; S1 part 2 (workspace accent colour) waits for Blacker's brand colour (Q15).
4. Before real data goes in: backups (onboarding Section 6), then Node B and monitoring.

## Open items
- Questions for the owner from S4 and S5: Q46 working hours (default 09:30 to 18:30), Q47 Blacker's holidays (only fixed-date ones seeded; the live workspace has none), Q48 reminder lead time (15 minutes), Q49 lead score weights. All in `docs/open-questions.md`.
- Maps on the live site need the merge to `main` (see above). OpenStreetMap's tile server is then called by the API from Node A.
- Reminders and the 80% quota mark are recorded (audit log, My day) but not delivered to anyone until S9.
- Tunnel secret exposed in chat; rotation deferred by the owner (TODO in `infra/tofu/cloudflare/main.tf`).
- Keycloak admin console is publicly reachable; restrict it (Cloudflare Access) before real users.
- Demo data in production: seeded Blacker and test workspaces, `admin@blacker.example` without MFA.
- `deploy.yml` uses the classic Docker builder but the Dockerfile needs BuildKit.
- OpenTofu state lives at `~/designos-keys/tofu/cloudflare.tfstate` on the Mac (not backed up yet); the fallback origin was added in the dashboard and is not in state.
- Lost-reason starter list and other Phase 1 defaults are recorded in `docs/plans/phase-1.md` for the owner to confirm.
- Tamil and Arabic strings for the new screens are machine-drafted and need review (Q42).

## Don't redo
- Do not regenerate `~/designos/secrets/prod.sops.env` on Node A: the database was initialised with those passwords.
- Do not run `infra/scripts/harden-node.sh` on Node A (shared with live apps).
- Do not push many commits in a row: CI cancels the previous run on the same ref, and Actions minutes are limited.
- Do not start an E2E run before checking that the push went through (a rejected commit message leaves nothing to push).
