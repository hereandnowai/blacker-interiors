-- Files people attach to records (Phase 4 S4: the signed copy of a contract; later the proof of a payment). One row
-- is one file of something (`kind` and `entity_id`): its name, what it really is, its size and SHA-256, and where
-- it is kept in the object store. The row is the trail: who put the file there and when. The thing a file belongs
-- to is not a foreign key (it is one of several tables); such a thing is never removed while it has files.
CREATE TABLE app.attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('contract_signed_copy')),
  entity_id uuid NOT NULL,
  file_name text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 200),
  content_type text NOT NULL CHECK (content_type IN ('application/pdf','image/jpeg','image/png')),
  bytes integer NOT NULL CHECK (bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  object_key text NOT NULL CHECK (length(object_key) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, object_key)
);
CREATE INDEX attachments_entity_idx ON app.attachments(tenant_id, kind, entity_id, created_at);

ALTER TABLE app.attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.attachments TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.attachments TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER attachments_touch BEFORE UPDATE ON app.attachments
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.attachments TO designos_app, designos_platform;
