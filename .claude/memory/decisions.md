# Decisions (append-only)

## 2026-10-04: Production deploy gate is a typed confirmation
GitHub Free private repos cannot require environment reviewers. `deploy.yml` production job needs `target=production` and `confirm=deploy-production`. Rejected: paid plan (zero-cost rule).

## 2026-10-04: pgBackRest owns R2 retention; lifecycle rules are only guardrails
R2 lifecycle: abort multipart after 1 day plus a 40-day backstop (validated >=35). An age-based delete could remove a needed full backup. See `infra/tofu/cloudflare/r2.tf`, ADR-0008 addendum.

## 2026-10-04: Pull-based metrics from Node B; true replication lag
Prometheus on Node A scrapes Node B over WireGuard. Lag reports 0 when fully replayed (idle primary must not alert). Custom query in `infra/observability/postgres-exporter/standby-queries.yml`.

## 2026-10-04: x86 primary / ARM standby accepted with a guard
Physical replication across CPU architectures is unsupported by PostgreSQL (char signedness). Kept topology, banned pg_trgm/ltree/etc via `tooling/check-cross-arch-sql.sh`, and the real-hardware failover drill decides. Fallbacks: logical replication or a second x86 node. ADR-0007 addendum, open question Q43.

## 2026-10-04: Fence before promote in failover
`failover.sh` rotates the Cloudflare tunnel secret before promoting Node B so a returning Node A cannot serve traffic. After failover the secret differs from OpenTofu state; `tofu apply` after failback restores it.

## 2026-10-04: Builds use the classic Docker builder
`DOCKER_BUILDKIT=0` with `--memory=3g --memory-swap=3g` because BuildKit ignores the memory flag. Runner reaches Docker only through `infra/compose/node-a/runner-proxy.yml`.

## 2026-10-05: Node A is shared with live apps, so DesignOS changes are strictly additive
Found by reading Node A over SSH: running containers for UPI payment, Comptable Lite, Benefices and a to-do app (own cloudflared tunnel), host MySQL/Postgres, Odoo-like service on 8069, RDP. Owner confirmed they are real apps. Decision: do not touch existing containers/ports/tunnel/firewall, do not restart Docker, give DesignOS its own ports and network, skip the default-deny firewall script for now. The ADR-0007 memory budget assumed a dedicated box; about 23 GiB RAM is free, so cap DesignOS containers. Rejected: running `harden-node.sh` unchanged.
