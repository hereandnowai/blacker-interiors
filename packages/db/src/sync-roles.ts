import { DEFAULT_ROLE_PERMISSIONS, ROLE_KEYS } from "@designos/config";
import pg from "pg";

/**
 * Gives every tenant's system roles the permissions their default set gained since the tenant was created (for example
 * when a new module ships). Runs with the owner role after the migrations, on every deploy. Additive and idempotent:
 * it never removes a permission and never touches custom roles. Each role it changes gets one audit event.
 * Returns the number of roles that received at least one permission.
 */
export async function syncSystemRoles(ownerUrl: string): Promise<number> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  let changed = 0;
  try {
    await client.query("BEGIN");
    for (const key of ROLE_KEYS) {
      const result = await client.query(
        `WITH added AS (
           INSERT INTO app.role_permissions(tenant_id, role_id, permission)
           SELECT r.tenant_id, r.id, p.permission
             FROM app.roles r CROSS JOIN unnest($2::text[]) AS p(permission)
            WHERE r.is_system AND r.key = $1
           ON CONFLICT (tenant_id, role_id, permission) DO NOTHING
           RETURNING tenant_id, role_id, permission)
         INSERT INTO app.audit_events(tenant_id, actor_kind, action, entity_type, entity_id, after)
         SELECT tenant_id, 'system', 'system.roles.sync', 'role', role_id::text,
                jsonb_build_object('added', jsonb_agg(permission ORDER BY permission))
           FROM added GROUP BY tenant_id, role_id`,
        [key, [...DEFAULT_ROLE_PERMISSIONS[key]]],
      );
      changed += result.rowCount ?? 0;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
  return changed;
}
