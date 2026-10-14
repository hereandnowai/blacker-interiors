# Build, staging and production deploys (S13)

## How code gets from a commit to production

```
push to main
  -> ci (GitHub-hosted: guards, lint, types, unit, integration, images, drills)   [must pass]
  -> deploy: plan -> build on Node A (amd64, 3 GiB cap) -> push to the local registry
                  -> build on Node B (arm64, for failover; skipped until Node B has a runner)
                  -> staging: start, migrate, smoke test through the public URL, stop
  -> production: only when a person runs the "deploy" workflow with target=production and confirm=deploy-production
```

Pull request code never reaches a self-hosted runner. Nothing is deployed unless CI passed for that exact commit.

## One-time setup (you)

1. **Runners.** The CI runner on Node A (`docs/runbooks/ci-runner.md`) has no Docker and does not take deploy jobs.
   A deploy runner is a second one with Docker through the filter: start the filter
   (`docker compose -f infra/compose/node-a/runner-proxy.yml up -d`), then
   `NAME=node-a LABELS=self-hosted,linux,x64,node-a DOCKER_PROXY=tcp://127.0.0.1:2375 SEND_CI=0 bash infra/scripts/runner-install.sh`
   (needs `gh` logged in with repo scope; the registration token is fetched at run time and never printed).
   Node B (arm64) needs the same with its own name and label once it exists.
2. **Switches.** In the repository settings add variables `NODE_A_RUNNER=true` (and `NODE_B_RUNNER=true`, `NODE_A_REGISTRY_ADDR=10.88.0.1:5000`
   once Node B exists). Add secrets `ZOT_USER` and `ZOT_PASSWORD` (the registry login). Until the variable is set, the workflow does nothing.
3. **Secrets for the runner.** `sops` and an age key for CI at `/etc/designos/age/ci.key`, readable only by the runner user. Add its public key to
   `infra/compose/node-a/.sops.yaml`, re-encrypt `.env.sops` and `staging.env.sops`. The CI key is separate from the keys Node A and Node B use.
4. **Node B** needs `{"insecure-registries": ["10.88.0.1:5000"]}` in `/etc/docker/daemon.json`: the registry speaks plain HTTP, and traffic crosses
   only the encrypted WireGuard link.
5. **Infrastructure stack** (data, auth, observability, registry, edge) runs from a stable checkout at `/srv/designos/repo`, not from the runner's
   work directory, because Keycloak and Prometheus mount files from it. Update it with `git pull` and `docker compose ... up -d` per project.

## Deploying

- **Staging** happens by itself after every green CI run on main. It is stopped again afterwards. To look at it, run
  `infra/scripts/staging.sh up <tag>` on Node A and `staging.sh down` when finished.
- **Production**: Actions, deploy, Run workflow, target `production`, sha (optional), confirm `deploy-production`.
  The job takes an incremental backup, runs migrations, starts the new containers, waits until the API reports healthy and the public URL answers,
  and starts the previous version again if either check fails. The tag of the last healthy release is kept in `/var/lib/designos/last-good-tag`.

## Rules for migrations

Migrations run **before** the new containers start and are **not** rolled back on failure, so every migration must work with the previous release too:
add columns and tables first (expand), switch the code, and remove old ones only in a later release (contract). The CI integration suite applies all
migrations from scratch, and the isolation tests fail if a new table lacks row-level security.

## Rolling back by hand

```
IMAGE_TAG=<previous tag> docker compose --env-file <decrypted env> -p designos-app -f infra/compose/node-a/app.yml up -d api worker web
```

The database stays as it is. If a migration was the problem, fix forward with a new migration.

## Memory

Builds use Docker's classic builder with `--memory=3g --memory-swap=3g`, so a build can never take more than 3 GiB, and one job runs at a time
(one runner, `concurrency: deploy`). BuildKit is deliberately off because it ignores that flag.
