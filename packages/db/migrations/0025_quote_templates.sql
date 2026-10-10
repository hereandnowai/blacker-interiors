-- Quote templates (PRD M8, "build from templates"; Phase 2 S6b). A template is a named piece of a quote that a
-- workspace reuses: rooms with their usual items, a payment schedule, terms grouped under headings and a materials
-- table. It is kept as one document (`content`), in the shape a quote's content travels in, and is copied into a
-- quote when it is used: changing or deleting a template never changes a quote made from it.
CREATE TABLE app.quote_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
-- A workspace does not have two templates of one name, whatever the capitals.
CREATE UNIQUE INDEX quote_templates_name_idx ON app.quote_templates(tenant_id, lower(name));

ALTER TABLE app.quote_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.quote_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.quote_templates TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.quote_templates TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER quote_templates_touch BEFORE UPDATE ON app.quote_templates
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.quote_templates TO designos_app, designos_platform;
