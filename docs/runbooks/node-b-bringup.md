# Node B bring-up (S10)

Do these in order. Steps marked **you** need your accounts or shell access. Everything else is a script in this repo.
Nothing here costs money: Oracle Always Free, WireGuard, and containers already pinned in `docs/dependencies.md`.

## 1. Create the instance (you)

1. Create an Oracle Cloud account in your home region (Q2) and run `oci setup config` on your laptop.
2. Copy `infra/tofu/oracle/terraform.tfvars.example` to `terraform.tfvars` and fill in tenancy, region and your SSH public key.
3. Run `infra/scripts/oracle-a1-retry.sh`. Free ARM capacity is often exhausted, so it retries every 5 minutes until it succeeds.
   Leave it running. If the region has several availability domains, change `availability_domain_index` and run it again.
4. `tofu output wireguard_endpoint` gives the address Node A will dial.
5. First login needs SSH: set `ssh_allowed_cidrs = ["<your-ip>/32"]`, apply, log in, run step 2, then remove the line and apply again.

## 2. Harden Node B

```
sudo NODE_ROLE=b infra/scripts/harden-node.sh
```

Allowed inbound afterwards: Tailscale interface and UDP 51820. The Oracle security list opens the same single port.

## 3. Link the nodes

On each node, print its public key (the private key never leaves `/etc/wireguard`):

```
sudo infra/scripts/wireguard-setup.sh keygen b     # on Node B
sudo infra/scripts/wireguard-setup.sh keygen a     # on Node A
```

Then configure, giving each node the other's public key. Node A also needs Node B's endpoint:

```
sudo PEER_PUBLIC_KEY=<A's key> infra/scripts/wireguard-setup.sh configure b
sudo PEER_PUBLIC_KEY=<B's key> PEER_ENDPOINT=<wireguard_endpoint> infra/scripts/wireguard-setup.sh configure a
```

Success prints `link is up`. Node A is behind home NAT, so it dials out and keeps the mapping open.

## 4. Prepare Node A for the standby

1. Add `REPLICATION_PASSWORD`, `WIREGUARD_ADDR=10.88.0.1` and `POSTGRES_IMAGE` to `.env.sops` (see `prod.env.example`).
2. **A fresh database only:** the replication role and slot are created by `initdb/03-replication.sh` on first start. If production
   Postgres already holds data, create them by hand once:
   `CREATE ROLE replicator LOGIN REPLICATION PASSWORD '...'; SELECT pg_create_physical_replication_slot('node_b');`
   and append `host replication replicator 10.88.0.0/24 scram-sha-256` to `pg_hba.conf`, then reload.
3. Restart the data project so it publishes ports on the WireGuard address.

## 5. Start the standby

```
docker network create designos-net
cd infra/compose/node-b && docker compose --env-file node-b.env -f standby.yml up -d
```

The first start takes a base backup, so allow a few minutes. Check on Node A in Grafana: **Replication lag** should read 0, and the
alert `StandbyMissing` stays quiet once the target below is registered.

## 6. Register Node B with Node A's Prometheus

Write the target file Prometheus already watches (no restart needed):

```
echo '[{"targets":["10.88.0.2:9187"],"labels":{"node":"b"}}]' > infra/observability/prometheus/targets/postgres-standby.json
```

Keep this change out of git on Node A, or commit it once Node B really exists.

## 7. Uptime monitoring (you)

Open Uptime Kuma on Node B (`http://127.0.0.1:3001` through an SSH or Tailscale tunnel), create the admin account, and add HTTP monitors
for the platform, staging, auth and customer-fallback hostnames, plus a keyword monitor on the platform login page.
Set the notification channel to email through Brevo. Use a second channel that does not depend on Node A, because Node A hosts ntfy.

## What this does not prove until real hardware exists

- The WireGuard link and the real upload bandwidth (Q1).
- Streaming from an x86 primary to an ARM standby. CI proves replication logic on one architecture only; the S12 drill proves the pair.
  The guard `tooling/check-cross-arch-sql.sh` blocks the index types known to misbehave across the two.
