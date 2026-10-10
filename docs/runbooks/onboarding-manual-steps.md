# Bringing Phase 0 to life: the steps only you can do

Everything in the repository is written and tested without your accounts. This page lists, in order, what remains and which script does the rest.
Tick each step. A step marked **(blocks)** stops the ones after it.

## 1. Accounts and decisions

- [ ] **Cloudflare (blocks S9).** Add a payment method (needed for R2 and Cloudflare for SaaS even at zero usage) and set billing notifications to email.
      Create an API token with: Zone DNS edit, Cloudflare Tunnel edit, SSL and Certificates edit, R2 edit, Account settings read,
      Zone Settings edit (the four TLS/HTTPS zone settings in `security.tf`), Zone WAF edit (the sign-in rate limit ruleset) and Zone read.
      Limit zone permissions to the one platform zone.
      Store it with `sops`; never paste it into chat or git.
- [ ] **Oracle Cloud (blocks Node B).** Create the account in your home region (Q2), run `oci setup config`.
- [ ] **Brevo.** Create the free account, make an SMTP key, store it with `sops`, and add the DKIM records. The exact steps
      are in `docs/runbooks/email.md`. Until then e-mail is off and notifications show in the app only.
- [ ] **Web push keys.** Create the key pair and add it to the settings file: `docs/runbooks/web-push.md`. Until then
      push notifications are off.
- [ ] **Groq and Google AI Studio** (no Phase 0 code, start the clock). One GroqCloud organisation with Zero Data Retention on, send
      `docs/legal/groq-support-ticket.md`; one AI Studio project with billing never enabled.
- [ ] **Legal entity name, address, country (Q9)** and Blacker's GSTIN, address and logo (Q15). Placeholders are used until then.
- [ ] **Translations (Q42).** Review the Tamil and Arabic strings in `packages/i18n/src/messages` and the Tamil sign-in page.
- [ ] **Upload bandwidth in Mbps (Q1)** so image delivery can be tuned.

## 2. Keys

1. Generate your age master key. Keep it in your password manager and one offline copy (`infra/scripts/age-keys.md`).
2. Generate one age key each for Node A, Node B and the CI runner. Send only the public halves; add them to `infra/compose/node-a/.sops.yaml`.
3. Generate two backup passphrases (repository 1, repository 2) and keep them with the master key. Without them the backups cannot be read.

## 3. Node A (blocks the rest of the hardware work)

1. Install Docker Engine and the Compose plugin, Tailscale, WireGuard tools and smartmontools. Create a non-root admin user.
2. `sudo infra/scripts/harden-node.sh` (default `NODE_ROLE=a`). Verify with `sudo ufw status verbose`.
3. Start the stack from a stable checkout at `/srv/designos/repo`:
   data (`data.yml` creates the shared network), then `auth.yml`, `obs.yml`, `registry.yml`, `runner-proxy.yml`, then `app.yml` and `edge.yml`
   after the first images exist.
4. `infra/scripts/runner-install.sh` (needs `gh` logged in). Then set the repository variable `NODE_A_RUNNER=true` and secrets `ZOT_USER`, `ZOT_PASSWORD`.

## 4. Cloudflare edge (S9)

1. Copy `infra/tofu/cloudflare/terraform.tfvars.example` to `terraform.tfvars`, fill in account, zone and the Brevo DKIM values.
2. `tofu init -backend-config="path=$HOME/designos-keys/tofu/cloudflare.tfstate"` (the state holds the tunnel secret, so it is kept
   outside the repository and must be backed up with the keys), then `tofu plan`, read it, then `tofu apply`. This creates the tunnel, the four hostnames, the fallback origin, the R2 bucket and the email records.
3. `tofu output -raw tunnel_token` into `.env.sops` as `TUNNEL_TOKEN`, then start `edge.yml`.
4. Move the DMARC policy from `quarantine` to `reject` after two clean weeks of reports.

## 5. Node B (S10)

Follow `docs/runbooks/node-b-bringup.md` end to end: create the instance, harden it with `NODE_ROLE=b`, link the nodes with WireGuard, start the standby,
register it with Prometheus, add the Uptime Kuma monitors.

## 6. Backups (S11)

Before anything else in this section, check once that the database container has an init as its first process
(needed since 2026-10-10, ADR-0008 addendum; without it a failed WAL push restarts the database):

```
ssh hn@ai "docker inspect designos-data-postgres-1 --format '{{.HostConfig.Init}}'"
```

If it does not say `true`, the container predates the fix and has to be recreated once, at a quiet moment, from
the newest `main` in `~/designos/repo`: the `postgres` service of the data stack, through `~/designos/dc.sh` (which
decrypts the settings), the same way as the object store in `docs/runbooks/quote-pdf.md`. The site is down for
about half a minute; no data is touched, it lives in the volume. The exact command is not written here on
purpose: `dc.sh` lives on Node A, not in this repository. Ask for it when you are at this step.


Follow `docs/runbooks/restore-test.md` one-time setup: certificates, repository on Node B, Node A environment, R2 credentials, `backup-init.sh --full`,
timers. Run the first restore test by hand and confirm an `ok` row on the super-admin backups page.

## 7. Prove it (S12, S14)

1. Run the failover drill in a planned window using `docs/runbooks/failover.md` and record the timings in its drill table.
2. Run `infra/scripts/failback.sh` and record that too.
3. Walk through `docs/demo/phase-0-demo.md`.

## What needs no action from you

Rule guards, tenant isolation tests, the sign-in flow, observability configuration, all compose files, the OpenTofu modules and the simulated
replication, backup, restore and failover drills run in CI on every push.
