# Observability runbook (Node A)

Stack: Prometheus, Alertmanager, Loki, Alloy, OpenTelemetry Collector, Grafana, ntfy, GlitchTip, node-exporter, postgres-exporter.
Config lives in `infra/observability/`, compose in `infra/compose/node-a/obs.yml`. Everything is bound to localhost; reach it over Tailscale (SSH port forward) and never through the Cloudflare tunnel.

## Start, stop, check

```bash
# secrets (production values come from sops; this creates dev placeholders)
export OBS_SECRETS_DIR=$(bash infra/scripts/obs-dev-secrets.sh)
cd infra/compose/node-a
docker compose --env-file prod.env -f data.yml -f obs.yml up -d
bash ../../scripts/ensure-obs-roles.sh        # GlitchTip database and the read-only monitoring role (after migrations)
bash ../../scripts/validate-obs.sh            # official checkers + alert rule unit tests (no running stack needed)
bash ../../scripts/obs-smoke.sh               # proves scrape, rules, alert to ntfy, logs, traces, Grafana (CI runs this)
```

Ports (localhost only): Prometheus 59090, Grafana 53000, ntfy 58081, GlitchTip 58082, OTLP/HTTP 4318.

## One-time setup after the first start

1. **ntfy.** `docker exec -it designos-obs-ntfy-1 ntfy user add --role=admin <you>`, then `ntfy token add <you>`. Put the token in `$OBS_SECRETS_DIR/ntfy_token` and `docker compose restart alertmanager`. Subscribe your phone to topic `designos-alerts` on your ntfy server (the ntfy Android/iOS app supports self-hosted servers; iOS push needs the upstream relay, which this setup deliberately does not use, so use polling or the web app on iOS).
2. **Grafana.** Sign in as `admin` with `$OBS_SECRETS_DIR/grafana_admin_password`; the "DesignOS overview" dashboard and both data sources are provisioned and read-only.
3. **GlitchTip.** `docker exec -it designos-obs-glitchtip-1 ./manage.py createsuperuser`, sign in, create the organization and one project each for api, worker and web. Put each DSN in the sops environment as `GLITCHTIP_DSN` (api, worker). Registration is disabled.
4. **Metrics token.** Set `METRICS_TOKEN` (16+ characters) for the API and worker and write the same value to `$OBS_SECRETS_DIR/metrics_token`. Without it only private network addresses can scrape.

## What each alert means and what to do

| Alert | Severity | Meaning | First action |
|---|---|---|---|
| ApiDown | critical | API not answering scrapes for 2 min | `docker compose logs api`; check Postgres and Valkey health; restart the container |
| TunnelDown | critical | no cloudflared connections | the site is unreachable from outside; check internet, then `docker compose restart cloudflared`; if Node A is lost, start the failover runbook |
| PostgresDown | critical | database not answering | do not restart blindly; read logs, check disk space first |
| Api5xxRateHigh | critical | over 5% server errors for 5 min | open GlitchTip for the stack trace, correlate by request id |
| ReplicationLagHigh | critical | standby more than 5 min behind (RPO 5 min at risk) | check the WireGuard link and the standby's logs |
| StandbyMissing | critical | standby unreachable | same as above |
| BackupMissing / RestoreTestFailed | critical | no full backup in 8 days, or latest restore test failed | run the backup job manually, read `docs/runbooks/restore-test.md` |
| BackupNeverRecorded / RestoreTestStale | warning | backups not yet recorded, or no restore test for 35 days | schedule the missing run |
| ApiLatencyHigh | warning | p95 over 1 s for 10 min | look at the slowest routes on the dashboard |
| QueueBacklog / JobsFailing | warning | jobs piling up or failing | worker logs, then the failing job name in GlitchTip |
| WorkerDown | warning | worker not answering for 5 min | restart the worker container |
| DiskUsageHigh | warning | a disk is over 80% | prune Docker images and old logs; see capacity notes in ADR-0008 |

## Privacy rules built into the stack

- Metrics carry no tenant, user or full URL labels, only the route template and status class.
- Request spans carry route, status and request id; Alloy masks anything that looks like a credential before it reaches Loki; GlitchTip events are stripped of request data, cookies and user.
- Traces are not stored: spans become RED metrics, and a 10% sample is written to the collector's log (ADR-0007, "traces sampled to logs in v1").

## Known limitations

- `postgres-exporter` v0.20 marks the custom queries file (`queries.yml`) as deprecated; it still works and is used only for backup status. Revisit at the next exporter upgrade.
- SMART disk health is not scraped (the exporter needs privileged mode, which the compose policy forbids). Use `smartd` mail or ntfy alerts configured on the host.
- Quota counters (R2 bytes, AI pools) are added to the dashboard when S11 and Phase 3 create them.
- The first boot of GlitchTip and the full stack on Node A is verified when Node A access exists; CI proves the pipeline on a clean runner.
