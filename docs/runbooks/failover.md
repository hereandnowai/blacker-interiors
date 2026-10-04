# Failover and failback (S12)

Node B becomes the primary when Node A is down and will stay down long enough to matter. A person decides. The scripts do the work.
Targets: recovery point 5 minutes, recovery time 1 hour (PRD 4.4). The drill on real hardware records the actual numbers at the bottom of this page.

## Decide

Fail over when **all** of these hold:

1. The platform has been unreachable for 10 minutes or more, and you have confirmed it is not Cloudflare (check Cloudflare's status page).
2. Node A is unreachable from Node B over WireGuard **and** Cloudflare shows no tunnel connector. The script checks both and refuses otherwise.
3. You cannot restore Node A within about 30 minutes (power, router, disk, host failure).

Do **not** fail over for a slow site, a bad deploy (roll back instead), or a broken WireGuard link alone. If Node A is still serving visitors,
promoting Node B creates two databases that both accept writes, and one set of writes will be lost.

Who decides: the owner. If the owner cannot be reached within 15 minutes, any person with Node B access and this page may act.
Tell the owner by phone first, then start. Escalation order: owner, then the Cloudflare and Oracle accounts' recovery contacts.

## Before you start

On Node B, as the admin user:

- `/etc/designos/failover.env` (sops-decrypted) holds: `NODE_A_WG_ADDR`, `CF_ACCOUNT_ID`, `CF_TUNNEL_ID`, `CF_API_TOKEN`
  (permission Cloudflare Tunnel: Edit), `PLATFORM_URL`, `IMAGE_TAG` (the arm64 tag, `<sha>-arm64`), optional `NTFY_URL`.
- `/etc/designos/node-b.env` holds every variable `infra/compose/node-a/app.yml` and `infra/compose/node-b/failover.yml` need
  (database passwords, session secret, object store keys, `AUTH_PUBLIC_URL`).
- The arm64 images for `IMAGE_TAG` are in the registry on Node A **and cached on Node B**. If Node A is down the registry is down too, so
  `docker images` on Node B must already list them. The deploy pipeline pulls them on Node B after every release; check this monthly.

## Failover

```
sudo infra/scripts/failover.sh            # refuses unless Node A is down from two vantage points
sudo infra/scripts/failover.sh --force    # only after you verified it yourself
```

What it does, in this order (each step prints its time):

1. **Preflight.** Confirms Node B's database is a standby and prints the last transaction it received. Everything after that moment is lost.
2. **Two-vantage check.** WireGuard from Node B, and Cloudflare's own view of the tunnel connectors.
3. **Fence.** Rotates the tunnel secret through the Cloudflare API. Node A's old connector token stops working immediately, so even if Node A
   comes back it cannot serve traffic. This happens **before** promotion on purpose.
4. **Promote.** Stops file replication, promotes the database, switches WAL archiving to Node B's own repository, runs a write test.
5. **Start** Valkey and Keycloak, then the application containers, then cloudflared with the new token.
6. **Verify** that the platform answers through Cloudflare, then notify.

Users are signed out (sessions lived in Node A's Valkey) and queued background jobs are lost. Both are accepted trade-offs.

Afterwards: keep Node A **off or unplugged**. Take a full backup on Node B: `PG_CONTAINER=<standby container> infra/scripts/backup-run.sh full`.

## Failback

When Node A is healthy again, on Node A:

```
sudo infra/scripts/failback.sh --wipe-node-a-data --prepare-only   # no downtime: rebuilds A as a standby of B
sudo infra/scripts/failback.sh --wipe-node-a-data                  # the switch, in a maintenance window
```

The flag is mandatory because Node A's old database directory is deleted: it is behind Node B and has diverged. The switch stops writes on B,
copies files written on B back to A, waits until A has every WAL record, promotes A, rebuilds B as a standby of A, starts the services on A
and moves the tunnel back. Expected interruption: under five minutes.

After failback, in `infra/tofu/cloudflare` run `tofu apply`. The failover rotated the tunnel secret outside OpenTofu; apply writes
OpenTofu's secret back, which is harmless because no connector uses the rotated one any more. Then take a full backup on Node A.

## When something goes wrong

| Symptom | Meaning | Do |
| --- | --- | --- |
| "not down from both vantage points" | Node A or Cloudflare still sees a connector | Do not force. Find out why Node A is alive; restart its tunnel or fix WireGuard |
| "could not rotate the tunnel secret" | Cloudflare API unreachable or token lacks permission | Nothing was changed. Fix the token or the internet link on B; do not promote without fencing |
| promotion failed | The standby could not finish replay | Read `docker logs` of the standby; Node A's data is untouched |
| Keycloak not ready | Realm database problem | Check the Keycloak log; sign-in will fail but visitors can still view public pages |
| platform not reachable after start | cloudflared or web not healthy | `docker logs` of both; confirm `IMAGE_TAG` exists locally and is arm64 |
| failback: "Node A is missing WAL" | Replication fell behind during the window | Node B's database is stopped but intact; start it again (`docker compose ... start postgres-standby`) and re-run |

## Drill log

The simulated drill in CI (`infra/scripts/failover-drill-smoke.sh`) runs both directions with real databases on every push.
The drill on the real pair (WireGuard, ARM, registry cache, real Cloudflare) is part of Phase 0 acceptance. Record each run here.

| Date | Direction | Recovery time | Data lost | Notes |
| --- | --- | --- | --- | --- |
| _not yet run_ | A to B | | | needs Node A, Node B and the Cloudflare token |
| _not yet run_ | B to A | | | |
