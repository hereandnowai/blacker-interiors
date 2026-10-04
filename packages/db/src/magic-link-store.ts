import type { TenantTx } from "./client.js";

/** Persistence for @designos/auth magic links. Must run inside withTenant: RLS scopes every statement to the tenant. */
export interface MagicLinkRow {
  id: string;
  tenantId: string;
  subject: string;
  purpose: string;
  host: string;
  expiresAt: Date;
}

export function createMagicLinkStore(tx: TenantTx, tenantId: string) {
  return {
    async insert(r: {
      tokenHash: string;
      subject: string;
      purpose: string;
      host: string;
      expiresAt: Date;
    }): Promise<void> {
      await tx.$executeRaw`
        INSERT INTO app.magic_links(tenant_id, token_hash, subject, purpose, host, expires_at)
        VALUES (${tenantId}::uuid, ${r.tokenHash}, ${r.subject}, ${r.purpose}, ${r.host}, ${r.expiresAt})`;
    },
    /** One atomic UPDATE: exactly one caller can ever consume a link, and only before it expires. */
    async consume(tokenHash: string, now: Date): Promise<MagicLinkRow | null> {
      const rows = await tx.$queryRaw<
        { id: string; tenant_id: string; subject: string; purpose: string; host: string; expires_at: Date }[]
      >`
        UPDATE app.magic_links SET consumed_at = ${now}
         WHERE token_hash = ${tokenHash} AND consumed_at IS NULL AND expires_at > ${now}
        RETURNING id, tenant_id, subject, purpose, host, expires_at`;
      const row = rows[0];
      return row
        ? {
            id: row.id,
            tenantId: row.tenant_id,
            subject: row.subject,
            purpose: row.purpose,
            host: row.host,
            expiresAt: row.expires_at,
          }
        : null;
    },
    /** Distinguishes expired and already-used links from unknown ones, for error messages and audit only. */
    async status(tokenHash: string, now: Date): Promise<"unknown" | "used" | "expired"> {
      const rows = await tx.$queryRaw<{ consumed: boolean; expired: boolean }[]>`
        SELECT consumed_at IS NOT NULL AS consumed, expires_at <= ${now} AS expired FROM app.magic_links WHERE token_hash = ${tokenHash}`;
      const row = rows[0];
      if (!row) return "unknown";
      return row.consumed ? "used" : "expired";
    },
  };
}
