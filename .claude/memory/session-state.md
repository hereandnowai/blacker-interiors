# Session state — 2026-10-09

## Where we are
DesignOS is LIVE at `https://designos.ruthranraghavan.com` (landing page, sign-in redirect to Keycloak at `designos-auth.ruthranraghavan.com`). It runs on Node A at commit 5f80627 (the last CI-green commit). This is the Phase 0 foundation only: no Blacker features (Phase 1 not started), no seed data, no login user yet. Not safe for real client data yet: no backups, no Node B, no monitoring.

## What exists now
- **Cloudflare (owner's personal account, ruthranraghavan@gmail.com, never Shyam's):** account `3724def501a0ce44b6d295b06bd47e16`, zone `ruthranraghavan.com` (`c6671ca32145fb5f8229c582ba453d45`). OpenTofu applied 16 resources: tunnel `designos-prod` (`39c8cfcf-7e9a-4ae7-826e-a5a9449c0798`), 4 CNAMEs (designos, designos-staging, designos-auth, customers), R2 bucket `designos-backups`, SPF + DMARC, sign-in rate limit, 4 zone TLS settings. Fallback origin `customers.ruthranraghavan.com` was added in the dashboard and is NOT in tofu state (next apply will create/adopt it). State is local: `infra/tofu/cloudflare/terraform.tfstate` (git-ignored, not backed up). `terraform.tfvars` filled in (git-ignored); Brevo DKIM still empty.
- **Keys on the Mac, `~/designos-keys/` (outside the repo):** `master.key` (age master), `cloudflare.sops.env` (API token `designos-opentofu`, expires 2027-10-09, encrypted to master + Node A). Owner also holds in the Passwords app: `pgbackrest-repo1`, `pgbackrest-repo2`, `cloudflare-opentofu-token`.
- **Node A, all under `~/designos/` (no sudo used):** `repo/` (clone of hnai-research/designos), `secrets/prod.sops.env` (all generated secrets + TUNNEL_TOKEN, encrypted to master + Node A), `dc.sh` (decrypts to a temp env and runs compose in `infra/compose/node-a`), `start.sh` (idempotent bring-up, 5 stages), `build.log`. Age keys in `~/.config/sops/age/` (`keys.txt` = Node A, `ci.key` = runner, to be moved to `/etc/designos/age/ci.key` with sudo at runner install).
- **Containers (8):** designos-data-{postgres,valkey,seaweedfs,keycloak}-1, designos-app-{api,worker,web}-1, designos-edge-cloudflared-1, on network `designos-net`. Overrides: `POSTGRES_PORT=15432`, `PG_REPL_PORT=15433`, `WIREGUARD_ADDR=127.0.0.1`, `PG_MEM_LIMIT=4g`, `POSTGRES_IMAGE=designos-postgres:18.6` (local image). App images are local tags `127.0.0.1:5000/designos-{api,worker,web}:5f80627` (no registry running).
- `infra/compose/node-a/.sops.yaml` has the master, Node A and CI public keys; `AGE_PUBKEY_NODE_B` is still a placeholder, so sops encryption inside that directory fails until Node B exists (encrypt elsewhere with `--age`).

## Permissions that shape how we work
- Claude Code's auto-mode classifier blocks Claude from `tofu apply` (DNS changes) and from starting containers on Node A. The owner runs those: `ssh hn@ai '~/designos/start.sh'`, and tofu applies from a saved plan file. Read-only checks, builds, file writes and plans work.
- The connected Chrome extension is a different profile (Shyam's Cloudflare email prefilled), so dashboard work is done by the owner with step-by-step, one-click-at-a-time guidance and screenshots. The owner wants simple words and one step per message.

## Next steps
1. Give the owner a way to sign in: decide whether to run the seed (creates Blacker + a test tenant with `.example` users) or create the first real tenant/user; check Keycloak admin access (bootstrap admin `kcadmin`, password in `prod.sops.env`).
2. Before real data: backups (Section 6, R2 token limited to `designos-backups`), Node B (Oracle account is an owner item), monitoring (`obs.yml`), runner + registry.
3. Remaining owner items: Oracle account, Brevo key + DKIM, Groq/AI Studio accounts and the Groq ticket, legal entity name (Q9), upload bandwidth (Q1), Tamil/Arabic review (Q42), DMARC to reject after two clean weeks.
4. Write `docs/plans/phase-1.md` and wait for approval before any Phase 1 code (project rule). This is what the client actually needs to see.

## Open items the owner deferred or should know
- **Tunnel secret was pasted into chat** (`random_id` prints it in apply logs). Owner chose to defer rotation (2026-10-09). To fix: switch `main.tf` to `random_bytes` (TODO comment is there), apply, then refresh TUNNEL_TOKEN in `prod.sops.env` and restart cloudflared (short outage).
- `deploy.yml` builds with the classic builder (`--memory=3g`) but the Dockerfile needs BuildKit (`RUN --mount`). Built with BuildKit by hand; fix before the runner is used.
- Uncommitted in the repo: `CLAUDE.md` (auto lint/commit hook section), `.claude/` (hook, settings, memory), `docs/dependencies.md`, `docs/runbooks/onboarding-manual-steps.md`, `infra/compose/node-a/.sops.yaml`, `infra/tofu/cloudflare/main.tf` (TODO comment). Local `main` is 1 commit ahead of origin (cac808a, docs).
- The live site `ruthranraghavan.com` shares the zone: Always Use HTTPS is now on and minimum TLS is 1.2.

## Don't redo
- Do not re-run the CI debugging: replication, backup/PITR and failover-drill smoke scripts all pass; see gotchas.md.
- Do not push many commits in a row: CI cancels the previous run on the same ref (Actions minutes are limited).
- Do not regenerate `prod.sops.env`: the database volume was initialised with those passwords.
- Local Docker on the Mac is not running; heavy verification happens in CI or on Node A.
