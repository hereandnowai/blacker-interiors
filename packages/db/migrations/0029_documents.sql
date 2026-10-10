-- Printed documents other than quotes (ADR-0003; Phase 4 S3: contracts, later invoices). One row is one printed
-- document of something (`kind` and `entity_id`), in a language, as it stood when it was asked for. As for quote
-- PDFs, `input` is exactly what is printed and `input_hash` its SHA-256, so asking again while nothing has changed
-- finds the same row and the same file; the file lives in the object store under `object_key` with a checksum of
-- its own. The thing a document belongs to is not a foreign key (it is one of several tables): whoever removes
-- that thing removes its documents, and their files, with it.
CREATE TABLE app.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('contract')),
  entity_id uuid NOT NULL,
  locale text NOT NULL CHECK (locale IN ('en','ta','hi','ar')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','failed')),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  object_key text CHECK (length(object_key) <= 512),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes integer CHECK (bytes > 0),
  pages integer CHECK (pages > 0),
  error text CHECK (length(error) <= 500),            -- why printing failed, in words for the log; never shown as is
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  -- A document that is ready has a file, with its checksum, size and page count; one that is not has none.
  CONSTRAINT documents_ready CHECK
    ((status = 'ready') = (object_key IS NOT NULL AND sha256 IS NOT NULL AND bytes IS NOT NULL AND pages IS NOT NULL))
);
-- The same thing printed twice is one document.
CREATE UNIQUE INDEX documents_input_idx ON app.documents(tenant_id, kind, entity_id, locale, input_hash);

ALTER TABLE app.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.documents TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.documents TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER documents_touch BEFORE UPDATE ON app.documents
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.documents TO designos_app, designos_platform;
