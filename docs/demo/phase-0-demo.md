# Phase 0 demo script

About 20 minutes. Needs the real hardware for parts 5 and 6; parts 1 to 4 run on a laptop with `bash infra/scripts/dev-stack.sh` and `bash infra/scripts/dev-run.sh`.

## 1. Sign in as Blacker in three languages (3 min)

1. Open the platform URL. You are sent to the identity provider's sign-in page.
2. Sign in as the Blacker admin. Show that the admin is asked for a one-time code (multi-factor is mandatory for Admin).
3. In the header switch the language to Tamil, then Arabic. Point out that Arabic flips the whole layout right to left, including the menu and the settings page.
4. Show the privacy banner. Choices are stored as append-only consent records (API `GET /consents`), each tied to the text version shown.

## 2. Two tenants, two different worlds (3 min)

1. Open `/t/blacker`: Indian rupees, square feet, GST profile, English and Tamil.
2. Open `/t/test-interiors` as the Dubai tenant's user: dirhams, metres, VAT 5 percent, Arabic and English.
3. As the super admin open the admin area and show both tenants and the feature flags.

## 3. Isolation is tested, not promised (3 min)

1. Run `pnpm --filter @designos/db run test:integration` (or show the last CI run). One generated test per tenant table.
2. Show the meta-test that fails when a new table has no isolation test. Show a request without a tenant returning nothing.

## 4. Everything leaves a trail (2 min)

1. Open the audit viewer: show the entries for the sign-ins and the settings view you just did.
2. Show that the audit entry is written in the same transaction as the change (`apps/api/src/audit`).

## 5. Operations on real hardware (6 min)

1. Grafana: the overview dashboard (requests, errors, queue depth, replication lag, backups, disk). Trigger a test alert and show it arriving on the phone via ntfy.
2. Backups: the super-admin backups page lists every backup and the latest restore test. R2 usage is on the Grafana dashboard and alerts at 80 percent. Run `infra/scripts/restore-test.sh` live (about two minutes).
3. Replication: stop writes briefly, show the lag metric at zero and the standby refusing writes.

## 6. Failover (3 min of the drill, with the recorded timing)

Show the drill table in `docs/runbooks/failover.md`, then replay the key moments: Node A unplugged, `failover.sh` refusing without both vantage points,
fencing, promotion, the login page served from Node B through the same hostname, then failback.

## What the audience should leave knowing

Tenants cannot see each other. Money, tax and quotes will never involve AI. Costs are zero. The platform survives the loss of the home machine and
can prove its backups restore.
