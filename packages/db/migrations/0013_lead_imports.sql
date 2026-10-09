-- 0013: CSV import of leads (PRD M1 "CSV import", Phase 1 S6). One row per uploaded file. The API reads and checks
-- the file at upload time and stores every row here, already normalised, with whatever is wrong with it; the user sees
-- that as a preview. Starting the import queues a worker job that creates the leads from the valid rows in batches and
-- keeps `processed_rows` in step, so a retry continues where the last attempt stopped.
CREATE TABLE app.lead_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  filename text NOT NULL CHECK (length(filename) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','queued','running','done','failed')),
  total_rows integer NOT NULL CHECK (total_rows >= 0),
  valid_rows integer NOT NULL CHECK (valid_rows >= 0),
  processed_rows integer NOT NULL DEFAULT 0 CHECK (processed_rows >= 0),
  created_count integer NOT NULL DEFAULT 0 CHECK (created_count >= 0),
  -- [{ "line": 2, "lead": { ... } | null, "errors": ["phone_invalid", ...] }, ...] in file order
  rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
  ignored_columns text[] NOT NULL DEFAULT '{}',
  failure text CHECK (length(failure) <= 500),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT lead_imports_counts CHECK (valid_rows <= total_rows AND created_count <= valid_rows)
);
CREATE INDEX lead_imports_tenant_idx ON app.lead_imports(tenant_id, created_at DESC);

ALTER TABLE app.lead_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.lead_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.lead_imports TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.lead_imports TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER lead_imports_touch BEFORE UPDATE ON app.lead_imports FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.lead_imports TO designos_app, designos_platform;
