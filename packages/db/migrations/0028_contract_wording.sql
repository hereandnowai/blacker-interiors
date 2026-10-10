-- Contract wording (PRD M9: templates with merge fields, clause library; Phase 4 S3). A template is a named wording
-- that new contracts start from; one per workspace is the default. A clause in the library is a piece of wording
-- kept to be put into a template or a contract. Both are copied when they are used: changing or deleting one never
-- changes a contract. The contract carries its own wording (`document`); `merged_at` says when its merge fields
-- were filled in for good, which is when it went out.
CREATE TABLE app.contract_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX contract_templates_name_idx ON app.contract_templates(tenant_id, lower(name));
CREATE UNIQUE INDEX contract_templates_default_idx ON app.contract_templates(tenant_id) WHERE is_default;

CREATE TABLE app.contract_clauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX contract_clauses_title_idx ON app.contract_clauses(tenant_id, lower(title));

ALTER TABLE app.contract_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.contract_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.contract_templates TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.contract_templates TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER contract_templates_touch BEFORE UPDATE ON app.contract_templates
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contract_templates TO designos_app, designos_platform;

ALTER TABLE app.contract_clauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.contract_clauses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.contract_clauses TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.contract_clauses TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER contract_clauses_touch BEFORE UPDATE ON app.contract_clauses
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contract_clauses TO designos_app, designos_platform;

ALTER TABLE app.contracts
  ADD COLUMN document jsonb NOT NULL DEFAULT '{"sections":[]}'::jsonb CHECK (jsonb_typeof(document) = 'object'),
  ADD COLUMN merged_at timestamptz;
