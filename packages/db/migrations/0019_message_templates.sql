-- 0019: message templates (PRD M15: "`wa.me` click-to-chat links with pre-filled templated messages"). A template is
-- a short text with placeholders that staff send from their own WhatsApp. Every workspace starts with the built-in
-- ones (`key`), whose name and wording come from the translations until the workspace writes its own: `name` NULL
-- and a language missing from `bodies` mean "use the built-in". A workspace's own templates have no key, a name and
-- at least one text. `bodies` maps a language to its text, for example {"en": "Hello {name}", "ta": "..."}.
CREATE TABLE app.message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  key text CHECK (key IN ('hello','site_visit','follow_up')),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  bodies jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(bodies) = 'object'),
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT message_templates_named CHECK (key IS NOT NULL OR name IS NOT NULL),
  CONSTRAINT message_templates_own_text CHECK (key IS NOT NULL OR bodies <> '{}'::jsonb)
);
CREATE UNIQUE INDEX message_templates_builtin_idx ON app.message_templates(tenant_id, channel, key)
  WHERE key IS NOT NULL;
CREATE INDEX message_templates_order_idx ON app.message_templates(tenant_id, channel, position, id);

ALTER TABLE app.message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.message_templates TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.message_templates TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER message_templates_touch BEFORE UPDATE ON app.message_templates
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.message_templates TO designos_app, designos_platform;

-- The built-in templates for a tenant that has none of them yet. Runs as the caller, so the runtime role can only
-- ever create them for its own tenant (row-level security checks the inserts). Built-in rows are never deleted,
-- only switched off, so they are created once.
CREATE FUNCTION app.create_default_message_templates(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.message_templates WHERE tenant_id = p_tenant AND key IS NOT NULL) THEN
    INSERT INTO app.message_templates(tenant_id, channel, key, position)
    SELECT p_tenant, 'whatsapp', t.key, t.ord - 1
      FROM unnest(ARRAY['hello','site_visit','follow_up']) WITH ORDINALITY AS t(key, ord);
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION app.create_default_message_templates(uuid) TO designos_app, designos_platform;

DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT id FROM platform.tenants LOOP
    PERFORM app.create_default_message_templates(t);
  END LOOP;
END $$;
