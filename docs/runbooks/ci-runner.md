# CI on our own machine (the self-hosted runner)

GitHub Actions gives a private repository 2,000 free minutes a month on GitHub's machines; DesignOS uses them up
in about ten days. A **self-hosted runner** is GitHub's own small program that runs on Node A instead: it connects
out to GitHub (nothing connects in), takes the jobs of this repository, runs them on Node A, and reports back.
GitHub does not count those minutes. (GitHub announced a fee of $0.002 a minute for self-hosted runners from March
2026, then postponed it "to re-evaluate"; as of October 2026 it is not charged. If it ever is, the way out is
Forgejo Actions or Woodpecker CI on the same machine.)

## How it is set up

- **Its own user** `gh-runner` (no sudo, no Docker group, cannot read anyone's home), home `/opt/gh-runner`, jobs in
  `/srv/designos/ci`. Your production secrets and their key in your own home stay out of its reach.
- **A systemd service** `actions.runner.hnai-research-designos.designos-ci-node-a.service` with limits on that
  service only: memory at most 8 GB, CPU at most six of the sixteen cores, low CPU and disk priority, so the live
  apps on Node A keep the room they need. One job at a time.
- **Labels** `self-hosted, linux, x64, designos-ci`. It does not take deploy jobs (those need Docker; `deploy.md`).
- Your other runner on this machine (for the UPI payment gateway) is a separate service and is not touched.

## Install it (once)

```
ssh -t hn@ai 'bash ~/designos/runner-install.sh'
```

It asks for your sudo password once. It creates the user and folders, downloads the runner (checked against the
checksum GitHub publishes), registers it with the repository (the token is fetched with `gh` and never printed),
installs the service with its limits, then sets the repository variable `CI_RUNNER` to `self` and starts a run.
Safe to run again. (`~/designos/runner-install.sh` is `infra/scripts/runner-install.sh`.)

## What runs where

The workflow `ci.yml` follows the repository variable `CI_RUNNER`:

| `CI_RUNNER` | Runs on Node A | Runs on GitHub's machines |
| --- | --- | --- |
| `self` | guards (rules, gitleaks), quality (format, lint, typecheck, unit tests, OpenAPI, production build), AI worker, integration (database, API, worker), OpenTofu, workflow files | nothing; the Docker jobs (compose, replication, failover drill, Postgres image, images) are skipped and say so |
| anything else | nothing | everything, as before |

Without Docker, the integration job starts PostgreSQL (the machine's own 16), Valkey and SeaweedFS as its own
processes on ports clear of the live stack (`tooling/ci-native-services.sh`), and fetches the PDF browser over
IPv4 (`tooling/ci-chromium.sh`: Node A's IPv6 route to the download hosts hangs). Keycloak is not started there, so
the few tests that need it are skipped. The nightly browser tests (`e2e.yml`) and the observability proofs
(`obs.yml`) need Docker: while `CI_RUNNER` is `self` they run only when started by hand on GitHub's machines.

To run everything on GitHub's machines once (when minutes are left): Actions, `ci`, "Run workflow", tick
"hosted". To send CI back for good: `gh variable set CI_RUNNER --body hosted --repo hnai-research/designos`.

## Looking after it

- Is it there: GitHub, the repository, Settings, Actions, Runners (`designos-ci-node-a`, Idle or Active).
- On Node A: `systemctl status actions.runner.hnai-research-designos.designos-ci-node-a.service`, logs with
  `journalctl -u` the same name.
- Disk: jobs leave their checkout in `/srv/designos/ci` (a few GB); tools are cached in `/opt/gh-runner/.cache`.
- Stop it: `sudo bash -c 'cd /opt/gh-runner && ./svc.sh stop'`. Remove it: the same with `./svc.sh uninstall`, then remove it on
  GitHub (Settings, Actions, Runners), and set `CI_RUNNER` back to `hosted`.
