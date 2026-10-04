-- 0003: tenant-scoped business tables (ADR-0001). Every table: tenant_id, created_at, updated_at, created_by, RLS ENABLE + FORCE, one policy.
CREATE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION app.current_tenant() TO designos_app, designos_platform;

CREATE FUNCTION app.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE TABLE app.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, id)
);
CREATE TABLE app.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  role_id uuid NOT NULL,
  permission text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, role_id, permission)
);
CREATE TABLE app.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles(tenant_id, id),  -- a role from another tenant cannot be granted
  UNIQUE (tenant_id, user_id)
);
CREATE TABLE app.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, name)
);
CREATE TABLE app.tenant_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  value jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, key)
);
CREATE TABLE app.consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  subject_kind text NOT NULL CHECK (subject_kind IN ('user','visitor','client')),
  subject_ref text NOT NULL,           -- user id, or salted hash for visitors
  purpose text NOT NULL,               -- e.g. ai_free_tier_data_use, marketing
  decision text NOT NULL CHECK (decision IN ('granted','declined','withdrawn')),
  text_version text NOT NULL,
  locale text NOT NULL,
  providers text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX consents_subject_idx ON app.consents(tenant_id, subject_kind, subject_ref, purpose);
CREATE TABLE app.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user','visitor','client','system','platform')),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  request_id text,
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX audit_events_tenant_time_idx ON app.audit_events(tenant_id, created_at DESC);
CREATE INDEX audit_events_entity_idx ON app.audit_events(tenant_id, entity_type, entity_id);

-- Audit log is append-only: no UPDATE or DELETE for anyone at runtime.
CREATE FUNCTION app.audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_events is append-only'; END $$;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON app.audit_events
  FOR EACH ROW EXECUTE FUNCTION app.audit_immutable();

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    IF t <> 'audit_events' THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO designos_app, designos_platform;
REVOKE UPDATE, DELETE ON app.audit_events FROM designos_app, designos_platform;

-- Platform tables the app role may touch are also tenant-fenced.
-- Users: visible only if they hold a membership in the current tenant.
ALTER TABLE platform.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.users FORCE ROW LEVEL SECURITY;
CREATE POLICY members_of_current_tenant ON platform.users FOR SELECT TO designos_app
  USING (EXISTS (SELECT 1 FROM app.memberships m WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant()));
CREATE POLICY platform_all ON platform.users TO designos_platform USING (true) WITH CHECK (true);
-- Quota counters: own tenant rows, plus the platform pool (tenant_id NULL) read-only.
ALTER TABLE platform.quota_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.quota_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY quota_read ON platform.quota_counters FOR SELECT TO designos_app
  USING (tenant_id = app.current_tenant() OR tenant_id IS NULL);
CREATE POLICY quota_update ON platform.quota_counters FOR UPDATE TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON platform.quota_counters TO designos_platform USING (true) WITH CHECK (true);
-- Feature flags: global (NULL) or own tenant.
ALTER TABLE platform.feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.feature_flags FORCE ROW LEVEL SECURITY;
CREATE POLICY flags_read ON platform.feature_flags FOR SELECT TO designos_app
  USING (tenant_id = app.current_tenant() OR tenant_id IS NULL);
CREATE POLICY platform_all ON platform.feature_flags TO designos_platform USING (true) WITH CHECK (true);
