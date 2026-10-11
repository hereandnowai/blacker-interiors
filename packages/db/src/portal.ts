import { assertUuid, type TenantTx } from "./client.js";

/**
 * A client's sessions in the portal (PRD M6; Phase 3 S9; ADR-0002). Must run inside withTenant: row-level
 * security scopes every statement to the workspace. Only the hash of a session's secret is ever kept.
 */
export interface PortalSessionRow {
  id: string;
  clientId: string;
  host: string;
  expiresAt: Date;
  lastSeenAt: Date;
  createdAt: Date;
}

interface Raw {
  id: string;
  client_id: string;
  host: string;
  expires_at: Date;
  last_seen_at: Date;
  created_at: Date;
}
const toRow = (r: Raw): PortalSessionRow => ({
  id: r.id,
  clientId: r.client_id,
  host: r.host,
  expiresAt: r.expires_at,
  lastSeenAt: r.last_seen_at,
  createdAt: r.created_at,
});

const HASH = /^[0-9a-f]{64}$/;
const hash = (value: string): string => {
  if (!HASH.test(value)) throw new Error("A session is looked up by the hash of its secret");
  return value;
};

/** Signs a client in on a hostname for `days`. */
export async function createPortalSession(
  tx: TenantTx,
  o: { tenantId: string; clientId: string; tokenHash: string; host: string; days: number },
): Promise<PortalSessionRow> {
  assertUuid(o.tenantId);
  assertUuid(o.clientId, "client id");
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.portal_sessions (tenant_id, client_id, token_hash, host, expires_at)
    VALUES (${o.tenantId}::uuid, ${o.clientId}::uuid, ${hash(o.tokenHash)}, ${o.host.toLowerCase()},
            now() + make_interval(days => ${Math.trunc(o.days)}::int))
    RETURNING id, client_id, host, expires_at, last_seen_at, created_at`;
  const row = rows[0];
  if (!row) throw new Error("The session was not recorded");
  return toRow(row);
}

/**
 * The session with this secret on this hostname, if it is still good: not ended, not run out. Being found also
 * notes that the client was here (at most once a minute, so that a page of requests is one write).
 */
export async function usePortalSession(
  tx: TenantTx,
  o: { tokenHash: string; host: string },
): Promise<PortalSessionRow | null> {
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT id, client_id, host, expires_at, last_seen_at, created_at
      FROM app.portal_sessions
     WHERE token_hash = ${hash(o.tokenHash)} AND host = ${o.host.toLowerCase()}
       AND revoked_at IS NULL AND expires_at > now()`;
  const row = rows[0];
  if (!row) return null;
  await tx.$executeRaw`
    UPDATE app.portal_sessions SET last_seen_at = now()
     WHERE id = ${row.id}::uuid AND last_seen_at < now() - interval '1 minute'`;
  return toRow(row);
}

/** The client signs out: this session is over. False when it was not a session that was still good. */
export async function endPortalSession(tx: TenantTx, o: { tokenHash: string }): Promise<boolean> {
  const changed = await tx.$executeRaw`
    UPDATE app.portal_sessions SET revoked_at = now()
     WHERE token_hash = ${hash(o.tokenHash)} AND revoked_at IS NULL`;
  return changed > 0;
}

/** Staff end every session of a client, and with them every link that has not been used yet. Returns how many sessions. */
export async function endPortalAccess(
  tx: TenantTx,
  o: { clientId: string; subject: string },
): Promise<number> {
  assertUuid(o.clientId, "client id");
  await tx.$executeRaw`
    UPDATE app.magic_links SET consumed_at = now()
     WHERE subject = ${o.subject} AND consumed_at IS NULL`;
  return tx.$executeRaw`
    UPDATE app.portal_sessions SET revoked_at = now()
     WHERE client_id = ${o.clientId}::uuid AND revoked_at IS NULL AND expires_at > now()`;
}

/** How a client stands with the portal: sessions that are good now, when they were last here, links still open. */
export async function portalAccessOf(
  tx: TenantTx,
  o: { clientId: string; subject: string },
): Promise<{ sessions: number; lastSeenAt: Date | null; openLinks: number }> {
  assertUuid(o.clientId, "client id");
  const rows = await tx.$queryRaw<{ sessions: number; last_seen_at: Date | null; open_links: number }[]>`
    SELECT (SELECT count(*)::int FROM app.portal_sessions s
             WHERE s.client_id = ${o.clientId}::uuid AND s.revoked_at IS NULL AND s.expires_at > now()) AS sessions,
           (SELECT max(s.last_seen_at) FROM app.portal_sessions s WHERE s.client_id = ${o.clientId}::uuid) AS last_seen_at,
           (SELECT count(*)::int FROM app.magic_links m
             WHERE m.subject = ${o.subject} AND m.consumed_at IS NULL AND m.expires_at > now()) AS open_links`;
  const row = rows[0];
  return {
    sessions: row?.sessions ?? 0,
    lastSeenAt: row?.last_seen_at ?? null,
    openLinks: row?.open_links ?? 0,
  };
}
