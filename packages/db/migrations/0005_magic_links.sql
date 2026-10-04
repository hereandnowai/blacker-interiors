-- 0005: single-use, host-bound magic links for client and vendor portal access (ADR-0002).
-- Only the SHA-256 hash of the token is stored. Consumption is one atomic UPDATE (see packages/db/src/magic-link-store.ts).
CREATE TABLE app.magic_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  subject text NOT NULL,            -- client or vendor reference (e.g. contact id or email)
  purpose text NOT NULL,            -- e.g. portal_login, deck_access
  host text NOT NULL CHECK (host = lower(host)),  -- the hostname the link was issued for; presenting it elsewhere burns it
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX magic_links_tenant_expiry_idx ON app.magic_links(tenant_id, expires_at);
ALTER TABLE app.magic_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.magic_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.magic_links TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.magic_links TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER magic_links_touch BEFORE UPDATE ON app.magic_links FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.magic_links TO designos_app, designos_platform;
