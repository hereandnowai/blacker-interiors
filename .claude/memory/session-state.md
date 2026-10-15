# Session state — 2026-10-15

## Where we are
DesignOS is **live at `https://designos.ruthranraghavan.com`** on Node A, running `970ca30` (deployed by the owner on 2026-10-11; migrations up to 0073; health checks, the worker's covering self-test and PDF self-test passed on the server). All code is on branch `feat/phase-1-s1-design-system` (pushed; head `fec42fe`, docs only after `970ca30`). `main` was moved forward to the branch once on 2026-10-11 and is behind it again; nothing on `main` is needed for the live site (compose files unchanged since).

Built: Phases 1, 2, 4 and 5 complete; Phase 3 mostly built (floor plans with editor, picture, scale and 3D; design studio; deck PDF; first estimate; Blender renders, off on the live site; AI worker and plan reading; the public plan page "upload a plan, get an indicative proposal"; the client portal with sign-in link, quotes, invoices, how to pay and design approval; a design that starts furnished by rule). Phase 6 has only its plan. Each phase plan's progress log (`docs/plans/phase-N.md`) is the detailed record; read the end of `docs/plans/phase-3.md` first.

What is OFF on the live site: AI (no `AI_WORKER_TOKEN` or Groq key in `~/designos/secrets/prod.sops.env`, `ai-worker` not started: `docs/runbooks/ai.md`), the public plan page (until rates are typed in Settings, Plan page), renders, e-mail and push (no keys). Live data: workspace `blacker` with the starter data (seeded 2026-10-11: 42 catalogue items with rates, a sample project with the reference quote), the owner's project "Annanagar" with an empty plan "102/5"; sign-in `admin@blacker.example` (password chosen by the owner, never seen by Claude; no MFA). The live database is otherwise demo data.

## CI on Node A (2026-10-15)
GitHub's free minutes are used up every month, so `ci.yml` runs on a self-hosted runner on Node A (`docs/runbooks/ci-runner.md`): repository variable `CI_RUNNER=self`, runner `designos-ci-node-a` under its own user `gh-runner` (no sudo, no Docker), service capped at 8 GB and six cores. **Installed by the owner on 2026-10-15** (`ssh -t hn@ai 'bash ~/designos/runner-install.sh'`); every push now runs there, about 15 minutes for a whole run, one job at a time. Jobs that need Docker (compose, replication, failover drill, Postgres image, images), `e2e.yml` and `obs.yml` are skipped there and run only by hand on GitHub's machines ("Run workflow", tick "hosted"). First runs found three things, all fixed: SeaweedFS blocked by a trial's sockets in `/tmp`, OCR tests over 5 s under the cap, and the Keycloak switch (`'' ` is false in expressions).

## The owner's priority (2026-10-11, with his client beside him)
"i don't want to do any manual work. i need the design output when a floor plan is given." PRD 1 calls this the signature feature. Done so far: `furnishRoom` (`packages/floorplan/src/furnish.ts`) and "Furnish every room for me to start with" on a project's "Start a design" form. The rules that still hold: a person confirms AI-read rooms and verifies a plan before a firm deck or quote (PRD D6); no AI pictures (Rule 2); no AI pricing.

## Last thing I was doing
Walking the owner through it on the live site: plan with typed rooms → "Start a design" furnished → 3D → deck → verify plan → "Make the first estimate". He has not reported the result. His plan "102/5" has no rooms (saved empty, then a picture added), so it cannot be furnished as it is.

## Next steps
1. One press from a plan's picture: read the rooms (AI), the person confirms once, then the furnished design and its deck follow by themselves. Start from `apps/web/src/components/plan-reading.tsx` and `POST /projects/:id/designs` (`furnish`).
2. A PDF as a plan's source (he tried to upload one; only JPEG/PNG is taken): turn its first page into a picture in the worker (Playwright's Chromium can render a PDF) — PRD 8 step 1, Phase 3 S3 part 2.
3. The furnished top view of each room in the design deck and in the visitor's indicative proposal (`packages/pdf-templates/src/deck.tsx`, `indicative.tsx`; draw module footprints into `drawingOf`).
4. Catalogue items for the kinds the starter catalogue lacks (cot, sofa, table, rug, crockery unit): ask the owner for names and rates; until then those lines are unpriced.
5. Then: the rest of S9 (approval room by room, pinned comments, options with a live price, a link by e-mail), S10 custom hostnames, the rest of Phase 3 visuals (V4, V6, V7), Phase 6.
6. Images for a new version: build on Node A (see "How to work here"), then give the owner the one deploy command.

## Open questions (owner)
- Switch AI on at the live site? Steps in `docs/runbooks/ai.md` (he must put the worker token and the Groq key into `prod.sops.env` and start `ai-worker`). Blocks AI reading on the live site.
- His client's own account (name, e-mail) instead of sharing `admin@blacker.example`; offered a script, no answer.
- P3-Q20 (how long a finished visit's pictures are kept), P3-Q21 (his rates for the plan page), P3-Q1 (Google AI Studio and its key), P3-Q18/Q19 (free-tier limits, monthly caps).
- Older open items still stand: Q42 (Tamil/Arabic wording review), Q46 to Q53, accountant's look at P4-Q3/Q7/Q11 and P5-Q5/Q6, e-sign choice P4-Q16, Blacker's brand colour Q15, backups and Node B before real data, the exposed tunnel secret, Keycloak admin console reachable from the internet.
- Whether to delete old build folders and images on Node A (`~/designos/build-*`, several GB each).

## How to work here
- **Working copy:** the main checkout `/Users/hnai/Downloads/clients/blacker-interiors` on branch `feat/phase-1-s1-design-system` (the second working copy was removed on 2026-10-15; its branch `feat/phase-3-next` is contained in it). Commit with explicit paths, never `git add -A`.
- **Edits:** the PostToolUse hook commits each file touched by Edit/Write on its own; this work used Bash heredocs or small Python patch scripts instead, then one conventional commit per slice. Commit bodies ≤ 100 characters per line, subjects lowercase.
- **Checks before every commit** (until the self-hosted runner is installed there is no CI: GitHub Actions minutes are used up until 2026-11-01; never ask to raise the limit). Use `pnpm run test --force` when in doubt: turbo may replay an old result: `pnpm run typecheck`, `pnpm run lint`, `pnpm run format:check`, `pnpm run test`; with `DATABASE_URL_APP/PLATFORM/OWNER` for the scratch PostgreSQL on 127.0.0.1:55432 (users `designos_app`/`dev-app-pw`, `designos_platform`/`dev-platform-pw`, `designos_owner`/`dev-owner-pw`, database `designos`): `cd packages/db && pnpm exec vitest run --config vitest.int.config.ts`, same in `apps/api` and for the worker's database-only files; `pnpm --filter @designos/web run build`; `bash tooling/run-guards.sh` (delete `apps/ai-worker/**/__pycache__` first); Python: `cd apps/ai-worker && uv run ruff format src tests && uv run ruff check . && uv run pytest -q`. After a migration: `cd packages/db && pnpm exec tsx src/migrate.ts && pnpm exec prisma db pull --force && pnpm exec prisma generate`, then `pnpm --filter @designos/api run openapi`. **The next free migration number is 0074.**
- **Client screens** are rehearsed in the Playwright Chromium against stand-ins, or rendered on their own (gotchas.md); the repository's E2E specs added since `90cf659` have never run.
- **Images on Node A** (Claude may do this; it may not start containers or run `tofu apply`): `ssh hn@ai` then `git -C ~/designos/repo fetch -q origin; git -C ~/designos/repo worktree add -q --detach ~/designos/build-<sha> <sha>; cd ~/designos/build-<sha>`; for each of `api worker web render ai-worker`: `DOCKER_BUILDKIT=1 docker build -q -f infra/docker/Dockerfile --target <t> -t 127.0.0.1:5000/designos-<t>:<sha> .` (about 4 minutes in all). The owner deploys: `ssh hn@ai '~/designos/deploy.sh <sha>'`. Check after: `docker exec -w /repo/apps/worker designos-app-worker-1 node --import tsx src/redact-selftest.ts` (and `src/pdf-selftest.ts`), and the containers' logs. Read-only database checks: copy a `.sql` file into `designos-data-postgres-1` and run `psql -U "${POSTGRES_USER:-postgres}" -d designos -At -f`.
- **Owner:** simple words, one step per message, exact commands; he is often with his client; never paste secrets; the Groq key for development is in `~/designos-keys/dev.env` (never print it).

## Don't redo
- Do not regenerate `~/designos/secrets/prod.sops.env`; do not run `infra/scripts/harden-node.sh` on Node A; never `--remove-orphans` on the data compose project (it would remove Keycloak).
- Do not tell the owner to run `~/designos/create-demo-login.sh` to load data: it resets the admin password. Use the `docker exec … src/seed.ts` command (decisions.md, 2026-10-11).
- Do not promise "upload a picture, get a design" on the live site until AI is switched on there and the one-press flow exists.
- Do not add `sentry` back, do not loosen `tooling/check-licences.sh`, do not touch model IDs without the owner's written approval in the session (Rule 3).
