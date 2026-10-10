-- Quote PDFs (PRD M8, ADR-0003, Phase 2 S8). One row is one printed document: a version of a quote, in a language,
-- with a letterhead, as it stood when it was asked for. `input` is exactly what was printed (the figures already
-- worked out by the engine), and `input_hash` its SHA-256: asking again while nothing has changed finds the same
-- row and the same file. The file itself lives in the object store under `object_key`, with its own SHA-256 so a
-- download can be checked against what was stored.
CREATE TABLE app.quote_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  quote_id uuid NOT NULL,
  version_id uuid NOT NULL,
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
  FOREIGN KEY (tenant_id, quote_id) REFERENCES app.quotes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.quote_versions(tenant_id, id) ON DELETE CASCADE,
  -- A document that is ready has a file, with its checksum, size and page count; one that is not has none.
  CONSTRAINT quote_documents_ready CHECK
    ((status = 'ready') = (object_key IS NOT NULL AND sha256 IS NOT NULL AND bytes IS NOT NULL AND pages IS NOT NULL))
);
-- The same thing printed twice is one document.
CREATE UNIQUE INDEX quote_documents_input_idx ON app.quote_documents(tenant_id, version_id, locale, input_hash);
CREATE INDEX quote_documents_quote_idx ON app.quote_documents(tenant_id, quote_id);

ALTER TABLE app.quote_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.quote_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.quote_documents TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.quote_documents TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER quote_documents_touch BEFORE UPDATE ON app.quote_documents
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.quote_documents TO designos_app, designos_platform;
