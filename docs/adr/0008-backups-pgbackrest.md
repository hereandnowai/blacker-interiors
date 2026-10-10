# ADR-0008: Backups: pgBackRest, Node B and Cloudflare R2

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** RPO 5 min; continuous WAL archiving; nightly backups; encrypted offsite copy within R2's 10 GB free tier; monthly automated restore test; SeaweedFS replication.

**Decision.**
- pgBackRest 2.5x (MIT) on Node A with two repositories: `repo1` = Node B over TLS (pgBackRest server mode) on the WireGuard address, `repo2` = Cloudflare R2 (`repo2-type=s3`, R2 endpoint, `repo2-storage-verify-tls=y`). Both repos use `repo-cipher-type=aes-256-cbc` with keys from the sops-encrypted env, so backups are encrypted client-side before leaving Node A.
- Archiving: `archive_mode=on`, `archive_command=pgbackrest archive-push`, `archive-async=y`, `archive_timeout=60s` so a WAL segment ships at least every minute even on quiet nights; combined with the streaming standby this meets RPO 5 min with margin.
- Schedule (deviation from "nightly full", see disagreement #11): `repo1`: full weekly (Sunday 02:00 IST), differential nightly, incremental every 6 h; retention 2 fulls, 14 days of diffs/incrs, WAL to cover the oldest full. `repo2` (R2): full weekly with retention 1, WAL archive retained for the same window; a `QuotaCounter` for R2 bytes is updated after each backup and alerts at 8 GB (80%); if the cap would be exceeded the R2 copy is skipped and alerted, never silently truncated.
- Keycloak's database is in the same cluster, so it is covered; Valkey is not backed up (queues are reconstructible, sessions re-login).
- SeaweedFS: continuous `filer.sync` to Node B (ADR-0007) is the primary file redundancy. Offsite: `rclone` (MIT) nightly sync of `tenants/*/documents` (generated PDFs, signed contracts, invoices) to an R2 bucket with server-side-agnostic client encryption (`rclone crypt`), metered under the same 10 GB cap; raster uploads and renders go offsite only when quota allows, oldest-first excluded, with a dashboard of what is not offsite.
- Restore test: `infra/scripts/restore-test.sh` runs monthly on Node B (cron, first Saturday): `pgbackrest restore --type=time --target=<yesterday 23:00>` into a scratch data directory on port 5433, start, run `pg_amcheck`, check row counts of `platform.tenants` and the latest `audit_events` timestamp against expected, run the tenant isolation smoke test against the restored DB, stop, delete, and write a `platform.backup_runs` row with duration and result. A failed or missing run within 35 days raises an alert and shows red on the super-admin health page (M18).
- R2 guardrails (Q3): Cloudflare billing notifications configured at the account level; pgBackRest alone owns retention in the bucket, because an age-based rule would delete a still-needed full backup. OpenTofu adds two guardrails only: a rule that aborts incomplete multipart uploads after 1 day, and a backstop rule that deletes objects older than 40 days (validated to stay at or above 35, longer than any retention window plus the restore test history), so a pgBackRest failure cannot let the bucket creep past 10 GB; the `QuotaCounter` alert at 8 GB remains the first warning.
- Secrets (Q8): sops + age with an age master key held by you (password manager plus offline backup) and one decryption key per node (Node A, Node B, CI runner); the pgBackRest cipher pass and R2 credentials are encrypted to all of them; without the master key the offsite copy is unrecoverable, and the runbook says so in bold.

**Consequences.** Point-in-time recovery to any minute within 14 days; two independent repos; R2 usage stays within the free tier by policy rather than hope. Weekly fulls mean a restore may replay up to 7 days of diffs/WAL; acceptable at this data size.

**Alternatives.** `pg_dump` nightly (no PITR, RPO hours); Barman (fine, but pgBackRest has native S3 + encryption + parallelism); WAL-G (good, less mature restore tooling); Postgres logical replication for backups (not a backup).

**Verification.** Phase 0 exit: restore test passes on Node B; `pgbackrest check` green for both repos; a deliberate table drop recovered via PITR in the drill.

## Addendum 2026-10-04: as built (S11)

- **Topology.** Node A drives everything. Node B runs only the pgBackRest TLS server (repo 1); a client certificate with common name `node-a` is the sole credential it accepts, and only for the `designos` stanza. Archiving and backups are pushed from the database container, so Node B holds no database credentials.
- **Configuration.** Structure is in git (`infra/compose/node-a/pgbackrest/`); addresses, keys and passphrases come from a sops-decrypted environment file. The R2 repository is a separate mounted file so a deployment without a Cloudflare account still runs repo 1.
- **R2 usage** is approximate: the sum of each backup's own size plus a 25% allowance for WAL, which pgBackRest does not report. It is exported to Prometheus through the node-exporter textfile collector and stored in `platform.quota_counters`; the alert fires at 80% of 10 GB.
- **Restore test** runs against Node B's local repository inside a container with no network, and also asserts that row-level security holds after a restore. A failed or unrecorded run is visible through `RestoreTestFailed` and `RestoreTestStale`.
- **Proof in CI** (`infra/scripts/backup-smoke.sh`): point-in-time recovery excludes a row written after the target, a wrong passphrase makes the test fail, and a wrong certificate is refused.
- **Open risk, unchanged:** restoring an x86 backup on ARM is covered by the S12 drill on the real pair (ADR-0007 addendum).

## Addendum 2026-10-10: PostgreSQL is not process 1 of its container

Found by the backup proof in CI, the first time it ran against all 54 migrations. With `archive-async=y`,
pgBackRest sends WAL from a background process that outlives the command PostgreSQL started. In a container
whose process 1 is PostgreSQL itself, that orphan becomes PostgreSQL's child; when it exits with an error (the
repository cannot be reached, or has no stanza yet), PostgreSQL 18 treats it as a crashed child and restarts the
whole database: "untracked child process exited with exit code 103", then "terminating any other active server
processes", every ten seconds for as long as the repository is away. With backups switched on, Node B being
down would have taken the live database down with it.

Decision: the database containers run with a small init as process 1 (`init: true` in
`infra/compose/node-a/data.yml` and `infra/compose/node-b/standby.yml`). The orphan is then the init's, and
PostgreSQL carries on; WAL simply queues until the repository is back, which is what archiving is meant to do.
`infra/scripts/backup-smoke.sh` now starts the database before the repository on purpose and fails if the
database restarted meanwhile. The database container on Node A was created before this: it must be recreated
once before backups are switched on (`docs/runbooks/onboarding-manual-steps.md`, section 6). Until then
`archive_command` is `/bin/true` there, so nothing is at risk.
