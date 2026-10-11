-- The client portal (PRD M6; Phase 3 S9; ADR-0002). A client is not a Keycloak user: they come in by a link
-- that is good once (app.magic_links), and what they get for it is a row here. Only the hash of the session's
-- secret is kept. A session belongs to one client of one workspace, on the hostname the link was made for.
CREATE TABLE app.portal_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  host text NOT NULL CHECK (host = lower(host)),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  -- Set when the client signs out, or when staff end every session of the client.
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES app.clients(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX portal_sessions_client ON app.portal_sessions (tenant_id, client_id, created_at DESC);

ALTER TABLE app.portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.portal_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.portal_sessions TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.portal_sessions TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER portal_sessions_touch BEFORE UPDATE ON app.portal_sessions
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.portal_sessions TO designos_app, designos_platform;
