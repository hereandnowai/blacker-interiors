# Session state — 2026-10-09 (late)

## Where we are
DesignOS is LIVE at `https://designos.ruthranraghavan.com` on Node A. Phase 0 is done; Phase 1 is in progress on the branch `feat/phase-1-s1-design-system` (pushed, not merged to `main`).

- **S1 design system and app shell:** live (deployed tag `6814589`).
- **S2 leads** (list, search, add, view, edit, delete; record-level access; money in minor units): built, CI and E2E green at `710b732`; images built on Node A as `6cb6ef4`.
- **S3 pipeline** (stages, board, move, lost reasons, stage history, pipeline settings): built and pushed as `9365cb1`; local checks green; CI and E2E were started; images building on Node A as `9365cb1`.
- Not built: S4 activities and follow-ups, S5 assignment/duplicates/scoring, S6 lead capture, S7 clients, S8 projects and conversion, S9 notifications, S10 exit. Phases 2 to 6 not started.

## Standing instruction from the owner (2026-10-09)
"Build all the remaining phases and do not stop." So: no stop for plan approval. Write each phase plan with defaults, record decisions and open questions in `docs/plans/phase-N.md`, and keep going slice by slice. Still pause for: deploys (owner runs the command), accounts only the owner can create (Brevo, Oracle, Groq, AI Studio), AI model choices (Rule 3) and Q32 before Phase 3 planning, and anything irreversible.

## How to work here (learned today)
- **Deploy:** push the branch; on Node A `git fetch`, `git worktree add ~/designos/build-<sha>`, build the three images with BuildKit tagged `127.0.0.1:5000/designos-{api,worker,web}:<sha>` (Claude may do this); the owner runs `ssh hn@ai '~/designos/deploy.sh <sha>'` (migrations, role sync, health gate, automatic rollback). Claude is blocked from starting containers on Node A and from `tofu apply`.
- **Tests locally:** scratch PostgreSQL 14 on port 55432 (see gotchas.md) for `@designos/db` and API integration tests; unit tests, typecheck, lint, `next build`. E2E only in CI: `gh workflow run e2e.yml --ref <branch>` (it runs automatically only on `main`).
- **Hook:** `.claude/hooks/lint-and-commit.sh` commits each edited `.ts/.tsx/.sh` file on its own. Stay on a feature branch and squash into conventional commits before pushing.
- **Owner:** wants simple words, one step per message, exact commands; never paste secrets in chat; uses the Mac Passwords app.

## Next steps
1. Confirm CI and E2E for `9365cb1`; fix anything red.
2. Owner deploys the newest green tag and looks at Leads (list and board).
3. S4 activities and follow-ups (activities table, timeline on the lead, follow-up due dates, "My day", reminders in the worker).
4. Then S5 to S10 in plan order; S1 part 2 (workspace accent colour) waits for Blacker's brand colour (Q15).
5. Before real data goes in: backups (onboarding Section 6), then Node B and monitoring.

## Open items
- Tunnel secret exposed in chat; rotation deferred by the owner (TODO in `infra/tofu/cloudflare/main.tf`).
- Keycloak admin console is publicly reachable; restrict it (Cloudflare Access) before real users.
- Demo data in production: seeded Blacker and test workspaces, `admin@blacker.example` without MFA.
- `deploy.yml` uses the classic Docker builder but the Dockerfile needs BuildKit.
- OpenTofu state lives at `~/designos-keys/tofu/cloudflare.tfstate` on the Mac (not backed up yet); the fallback origin was added in the dashboard and is not in state.
- Docker Desktop on the Mac was started and is waiting for the owner's password; it is not needed.
- Lost-reason starter list and other Phase 1 defaults are recorded in `docs/plans/phase-1.md` for the owner to confirm.
- Tamil and Arabic strings for the new screens are machine-drafted and need review (Q42).

## Don't redo
- Do not regenerate `~/designos/secrets/prod.sops.env` on Node A: the database was initialised with those passwords.
- Do not run `infra/scripts/harden-node.sh` on Node A (shared with live apps).
- Do not push many commits in a row: CI cancels the previous run on the same ref, and Actions minutes are limited.
