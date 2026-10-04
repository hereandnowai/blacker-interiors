-- 0002: platform schema. Not tenant-scoped business data; accessed through SECURITY DEFINER functions or the platform role.
CREATE TABLE platform.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('trial','active','suspended','closed')),
  region char(2) NOT NULL REFERENCES ref.countries(code),
  base_currency char(3) NOT NULL REFERENCES ref.currencies(code),
  default_locale text NOT NULL CHECK (default_locale IN ('en','ta','hi','ar')),
  locales text[] NOT NULL DEFAULT ARRAY['en'],
  length_unit text NOT NULL REFERENCES ref.units(code),
  area_unit text NOT NULL REFERENCES ref.units(code),
  timezone text NOT NULL,
  tax_profile jsonb NOT NULL DEFAULT '{}'::jsonb,
  branding jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_enabled boolean NOT NULL DEFAULT false,            -- pilot gating (Q33): Blacker only until Groq confirms in writing
  ai_policy text NOT NULL DEFAULT 'off' CHECK (ai_policy IN ('on','groq_only','off','local_only')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE TABLE platform.custom_hostnames (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  hostname text NOT NULL UNIQUE CHECK (hostname = lower(hostname)),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','pending_validation','active','moved','blocked','deleted')),
  ssl_status text NOT NULL DEFAULT 'pending',
  cf_id text,
  ownership_verification jsonb,
  ssl_validation_records jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX custom_hostnames_tenant_idx ON platform.custom_hostnames(tenant_id);
CREATE TABLE platform.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  keycloak_sub text UNIQUE,
  email text NOT NULL,
  display_name text,
  preferred_locale text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_idx ON platform.users(lower(email));
CREATE TABLE platform.platform_users (
  user_id uuid PRIMARY KEY REFERENCES platform.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('super_admin','support_agent')),
  support_access_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform.feature_flags (
  key text NOT NULL,
  tenant_id uuid REFERENCES platform.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  description text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX feature_flags_key_idx ON platform.feature_flags(key, COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE TABLE platform.quota_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES platform.tenants(id) ON DELETE CASCADE,  -- NULL = platform-wide pool
  scope text NOT NULL,
  key text NOT NULL,
  period text NOT NULL,
  used bigint NOT NULL DEFAULT 0,
  cap bigint NOT NULL,
  alerted_80 boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX quota_counters_idx ON platform.quota_counters(COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, key, period);
CREATE TABLE platform.backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('full','diff','incr','restore_test','failover_drill')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  result text NOT NULL DEFAULT 'running' CHECK (result IN ('running','ok','failed')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Minimal, tenant-agnostic resolution used by middleware BEFORE a tenant context exists (ADR-0001).
-- SECURITY DEFINER runs as the owner and returns only what resolution needs. Unverified hostnames resolve to nothing.
CREATE FUNCTION platform.resolve_tenant_by_host(p_host text)
RETURNS TABLE (id uuid, slug text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = platform, pg_temp AS $$
  SELECT t.id, t.slug FROM custom_hostnames h JOIN tenants t ON t.id = h.tenant_id
  WHERE h.hostname = lower(p_host) AND h.status = 'active' AND h.ssl_status = 'active' AND t.status IN ('trial','active')
$$;
CREATE FUNCTION platform.resolve_tenant_by_slug(p_slug text)
RETURNS TABLE (id uuid, slug text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = platform, pg_temp AS $$
  SELECT t.id, t.slug FROM tenants t WHERE t.slug = lower(p_slug) AND t.status IN ('trial','active')
$$;
REVOKE ALL ON FUNCTION platform.resolve_tenant_by_host(text), platform.resolve_tenant_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.resolve_tenant_by_host(text), platform.resolve_tenant_by_slug(text) TO designos_app, designos_platform;

-- Tenant row is visible to the app role only for the current tenant (settings page reads it).
ALTER TABLE platform.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON platform.tenants FOR SELECT TO designos_app
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY platform_all ON platform.tenants TO designos_platform USING (true) WITH CHECK (true);

GRANT SELECT ON platform.tenants TO designos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA platform TO designos_platform;
GRANT SELECT ON platform.users TO designos_app;
GRANT SELECT, UPDATE ON platform.quota_counters TO designos_app;
GRANT SELECT ON platform.feature_flags TO designos_app;
