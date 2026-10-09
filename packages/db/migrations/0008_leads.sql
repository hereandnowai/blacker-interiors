-- 0008: leads (PRD M1, Phase 1 S2). One row per enquiry. Pipeline stages arrive in S3, activities in S4.
-- Money: integer minor units plus ISO currency (never floats). The owner must be a member of the same tenant.
CREATE TABLE app.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),          -- E.164, normalised by the API with the tenant's country
  email text CHECK (email = lower(email) AND length(email) <= 254),
  source text NOT NULL DEFAULT 'other' CHECK (source IN
    ('website','widget','self_serve','meta_ads','google_ads','email','phone','whatsapp','walk_in','referral','csv_import','other')),
  property_type text CHECK (property_type IN
    ('apartment','villa','independent_house','office','retail','hospitality','other')),
  configuration text CHECK (length(configuration) <= 60),      -- free text, e.g. "3BHK"
  locality text CHECK (length(locality) <= 120),
  city text CHECK (length(city) <= 120),
  budget_min_minor bigint CHECK (budget_min_minor >= 0),
  budget_max_minor bigint CHECK (budget_max_minor >= 0),
  budget_currency char(3) REFERENCES ref.currencies(code),
  notes text CHECK (length(notes) <= 5000),
  owner_user_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')),
  -- 'simple' keeps Tamil and Arabic words as they are (no English stemming); built-in full-text search only (ADR-0007).
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,
    coalesce(name,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(email,'') || ' ' ||
    coalesce(configuration,'') || ' ' || coalesce(locality,'') || ' ' || coalesce(city,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app.memberships(tenant_id, user_id),
  CONSTRAINT leads_budget_currency CHECK ((budget_min_minor IS NULL AND budget_max_minor IS NULL) OR budget_currency IS NOT NULL),
  CONSTRAINT leads_budget_order CHECK (budget_min_minor IS NULL OR budget_max_minor IS NULL OR budget_min_minor <= budget_max_minor)
);
CREATE INDEX leads_tenant_created_idx ON app.leads(tenant_id, created_at DESC, id DESC);
CREATE INDEX leads_tenant_owner_idx ON app.leads(tenant_id, owner_user_id);
CREATE INDEX leads_tenant_phone_idx ON app.leads(tenant_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX leads_tenant_email_idx ON app.leads(tenant_id, email) WHERE email IS NOT NULL;
CREATE INDEX leads_search_idx ON app.leads USING gin(search);

ALTER TABLE app.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.leads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.leads TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.leads TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER leads_touch BEFORE UPDATE ON app.leads FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.leads TO designos_app, designos_platform;
