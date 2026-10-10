# ADR-0007: Two-node topology, Cloudflare Tunnel and failover

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6); amended 2026-10-04 with registry, socket policy, hardening and CI placement (Phase 0 approval changes 1, 2, 3, 5, 6)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** Node A (Ubuntu 24.04.5, Intel i9-11900 8C/16T, 31 GiB RAM + 4 GiB swap, 1.9 TB NVMe single disk, GTX 1660 Ti 6 GB unused for AI in Phases 0 and 1, headless, home connection with upload bandwidth still to be confirmed) is primary; Node B (Oracle Always Free ARM, 4 OCPU / 24 GB) is replica, backup target, monitor and failover; no inbound ports; 99.5% availability, RPO 5 min, RTO 1 h (PRD 3.1, 4.4).

**Decision.**
- Memory budget on 31 GiB (Phase 0 sizing, revisited each phase): Postgres 6 GiB shared buffers and work memory, Keycloak 1.5 GiB, web + api + worker 3 GiB, ai-worker 1 GiB (Phase 3), Valkey 1 GiB, SeaweedFS 1 GiB, observability stack 4 GiB, staging copy 4 GiB, CI runner 2 GiB, OS and headroom 7 GiB. Single NVMe: backups must leave the disk nightly (ADR-0008); SMART monitoring alerts.
- Node A runs Docker Compose projects: `edge` (cloudflared), `app` (web, api, worker x2, ai-worker), `data` (postgres 16 primary with pgBackRest, valkey, seaweedfs master+volume+filer+s3 gateway), `auth` (keycloak), `obs` (otel-collector, prometheus, grafana, loki, alloy, glitchtip, ntfy), `ai` (only if Q32 keeps local models: ollama + diffusers SD 1.5 with NVIDIA container toolkit, profile-gated), `ci` (GitHub Actions runner), `staging` (a second copy of app+data+auth with its own Postgres container, bound to the staging hostname).
- Node B runs: postgres 16 hot standby (streaming replication over WireGuard, `restore_command` from the pgBackRest repo as a safety net), pgBackRest repository, seaweedfs replica fed by `weed filer.sync` (A → B continuous), uptime-kuma probing Node A's public hostnames and tunnel health, grafana-agent shipping Node B metrics to Node A's Prometheus (and the reverse for Node A's up/down evidence), the same app images pulled but stopped, cloudflared installed with the same tunnel credentials but disabled.
- Inter-node network: plain WireGuard point-to-point (Node A initiates to Node B's public UDP port; Oracle security list opens only that port). All replication, backup and metrics traffic uses the WireGuard addresses; nothing is exposed publicly. Owner admin SSH to both nodes goes over Tailscale (admin access only, never application traffic; fallback is SSH over the WireGuard link).
- Public ingress: one named Cloudflare Tunnel `designos-prod` with ingress rules for `designos.<base>`, `designos-staging.<base>`, `designos-auth.<base>`, `customers.<base>` (the for-SaaS fallback origin) and a catch-all 404. DNS records are CNAMEs to the tunnel UUID, managed by OpenTofu. Because a tunnel is identified by its UUID not by the host running it, failover never changes DNS or certificates.
- Container registry: self-hosted zot (Apache-2.0) on Node A, bound to localhost and the WireGuard address only, htpasswd auth, garbage collection, Prometheus metrics; images are built on the Node A runner and pulled by Node B over WireGuard. GHCR is not used (500 MB private storage on GitHub Free, zero-cost rule).
- Docker socket policy: no service or CI job talks to `/var/run/docker.sock` directly. `docker-socket-proxy` (Tecnativa, Apache-2.0) exposes a filtered API with POST enabled only for containers, images, networks, volumes and exec; a policy check in `infra/scripts/compose-policy.sh` (run before every `compose up` and in CI) rejects any compose file that sets `privileged: true`, `network_mode: host`, `pid: host`, capabilities beyond the allow-list, or bind mounts outside `/srv/designos/workspace` (Postgres, SeaweedFS and registry data use named volumes). The CI runner user has access only to the proxy, never the socket.
- Host hardening (both nodes): ufw default deny inbound (Node A allows only `tailscale0`; Node B allows only WireGuard UDP 51820), unattended-upgrades, chrony, SSH key-only, fail2ban installed and armed only if a public SSH port ever exists.
- CI placement: GitHub-hosted runners run everything that is not a build or deploy (guards, lint, typecheck, unit, integration, E2E on main and nightly, OpenAPI diff, licence check, tofu plan), with Actions minutes tracked weekly against the 2,000 min/month free quota (80% alert). The Node A runner builds images (`--memory=3g`, one job at a time) and deploys. Staging is stopped by default and started on demand by deploy jobs or the owner, so staging and a build never overlap in memory.
- Residential constraints: Cloudflare free plan limits request bodies to 100 MB, so uploads are chunked (tus protocol via `@tus/server`, MIT) at 20 MB chunks; large deck downloads are served through the tunnel with Cloudflare cache for public deck links. Upstream bandwidth from Q1 decides whether image delivery needs stronger caching.
- Failover (manual decision, scripted execution; automatic promotion is deliberately out of scope in v1 to avoid split-brain on a flaky home link): `infra/scripts/failover.sh` on Node B: (1) confirm Node A unreachable from two vantage points (uptime-kuma + Cloudflare tunnel connector status via API); (2) `pgbackrest`-aware `pg_ctl promote`; (3) start `app`, `auth`, `valkey` on Node B with env pointing at local services; (4) start cloudflared on Node B; (5) rotate the tunnel token via Cloudflare API so a returning Node A connector is rejected (fencing); (6) post status to ntfy and GlitchTip. Target under 15 minutes of operator time.
- Failback: `failback.sh` rebuilds Node A's Postgres as a standby from the pgBackRest repo (`--type=standby`), reverses `filer.sync`, resyncs, then performs a planned switchover in a maintenance window with a new tunnel token for Node A.
- Degraded modes: with Node B alone, local models (if any) are unavailable (cloud chains continue), PDF concurrency drops to 1, and the restore-test job is paused.
- Observability: OpenTelemetry SDK in web/api/worker → collector → Prometheus/Loki/Tempo-less (traces sampled to logs in v1); dashboards for tunnel connector status, replication lag (RPO), queue depth, PDF timings, quota usage; alerts to ntfy and email.

**Consequences.** Low RTO without DNS changes; one tunnel to manage; Node B is kept busy (avoids Oracle idle reclaim). Manual failover means RTO depends on someone being reachable; documented in the runbook with escalation.

**Alternatives.** Both connectors active with Cloudflare load balancing (needs paid Load Balancing for health-based steering, and would route writes to a standby); Tailscale (free tier is a third-party service with account limits; WireGuard keeps it self-hosted); Patroni/etcd automatic failover (overkill and risky on two nodes without a witness); Kubernetes (k3s) (more moving parts than value on two nodes).

**Verification.** Phase 0 exit: failover drill promotes Node B and serves the login page via the tunnel within 1 h, then failback; replication lag alert fires in a test; tunnel token rotation blocks the old connector.


## Addendum 2026-10-04: observability as built (S8)

- Metrics: API and worker expose `/metrics` (token or private network only; hidden from OpenAPI). Labels are route template and status class only.
- Traces: manual request spans over OTLP to the collector, which derives RED metrics (`span_metrics`) and logs a 10% sample; no trace backend in v1.
- Logs: Alloy ships container logs to Loki through a read-only docker-socket-proxy and masks credential-like strings first. Retention 14 days.
- Errors: GlitchTip (Sentry protocol), scrubbed of request data, cookies and user.
- Alerts: 15 Prometheus rules with unit tests, delivered to a self-hosted ntfy through Alertmanager.
- Proof: `infra/scripts/validate-obs.sh` (official checkers) and `infra/scripts/obs-smoke.sh` (end to end) run in CI on every relevant change and weekly.
- Runbook: `docs/runbooks/observability.md`.

## Addendum 2026-10-04: Node B as built (S10)

- **Metrics are pulled, not shipped.** Node A's Prometheus scrapes Node B's exporters over WireGuard (`postgres-standby` job). No agent on Node B depends on Node A being up.
- **True replication lag.** The standby reports 0 when it has replayed everything it received, so an idle primary no longer looks like lag; the built-in replay-timestamp metric would have raised false alarms overnight.
- **Same names after promotion.** The standby container carries the network aliases `postgres` and `seaweedfs`, so `app.yml` and `edge.yml` run unchanged on Node B (ADR text above says "env pointing at local services"; aliases replace that).
- **Replication safety.** A physical slot (`node_b`) plus `max_slot_wal_keep_size` (20 GB default) stops a long outage from filling Node A's single disk, and `restore_command` falls back to the pgBackRest repository.
- **Architecture risk, now explicit.** Node A is x86-64 and Node B is ARM64. PostgreSQL does not officially support physical replication or restore across CPU architectures, mainly because `char` is signed on x86 and unsigned on ARM. That corrupts lookups in `pg_trgm`, `ltree` and similar index types. Decision: keep the topology, ban those extensions with a CI guard, and make the S12 drill run on the real pair, including a restore on Node B of a backup taken on Node A. If the drill shows any mismatch, the fallback is logical replication or a second x86 node (a decision for the owner).
- **ARM images.** Application images for failover are arm64 and are built natively on Node B by a second self-hosted runner (S13), tagged `<sha>-arm64`. Emulated builds on Node A were rejected as too slow.
- **Monitoring while Node A is down.** Uptime Kuma runs on Node B with email notification, since ntfy lives on Node A.

## Addendum 2026-10-10: no local models (Q32)

The owner closed Q32 with no local models, so "local models (if any)" in the degraded modes above is "none":
Node B alone loses nothing on the AI side.
