-- 0015: projects and their teams (PRD M2, Phase 1 S8). A project is a piece of work for a client, usually at one of
-- the client's properties (the address and configuration live on the property). Areas are stored in square
-- millimetres (PRD 4.2: millimetres are the base unit) and shown in the workspace's area unit; the budget band is in
-- minor units with its currency. `source_lead_id` is the lead the project was converted from, when there was one.
CREATE TABLE app.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  client_id uuid NOT NULL,
  property_id uuid,
  status text NOT NULL DEFAULT 'planning' CHECK (status IN
    ('planning','design','execution','on_hold','completed','cancelled')),
  carpet_area_mm2 numeric(20,3) CHECK (carpet_area_mm2 >= 0),
  built_up_area_mm2 numeric(20,3) CHECK (built_up_area_mm2 >= 0),
  budget_min_minor bigint CHECK (budget_min_minor >= 0),
  budget_max_minor bigint CHECK (budget_max_minor >= 0),
  budget_currency char(3) REFERENCES ref.currencies(code),
  -- Keys of the style library (PRD M4); the library itself arrives with the design studio in Phase 3.
  style_preferences text[] NOT NULL DEFAULT '{}' CHECK (style_preferences <@ ARRAY[
    'modern','contemporary','minimal','scandinavian','industrial','indian_contemporary','traditional','luxury',
    'arabic_majlis']),
  scope text CHECK (length(scope) <= 5000),                    -- what the work covers, in the firm's own words
  source_lead_id uuid,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, coalesce(name,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  -- A client or a property that has projects cannot be removed from under them.
  FOREIGN KEY (tenant_id, client_id) REFERENCES app.clients(tenant_id, id),
  FOREIGN KEY (tenant_id, property_id) REFERENCES app.properties(tenant_id, id),
  FOREIGN KEY (tenant_id, source_lead_id) REFERENCES app.leads(tenant_id, id),
  CONSTRAINT projects_budget_currency CHECK ((budget_min_minor IS NULL AND budget_max_minor IS NULL) OR budget_currency IS NOT NULL),
  CONSTRAINT projects_budget_order CHECK (budget_min_minor IS NULL OR budget_max_minor IS NULL OR budget_min_minor <= budget_max_minor)
);
CREATE INDEX projects_tenant_created_idx ON app.projects(tenant_id, created_at DESC, id DESC);
CREATE INDEX projects_client_idx ON app.projects(tenant_id, client_id);
CREATE INDEX projects_search_idx ON app.projects USING gin(search);
-- One lead becomes at most one project.
CREATE UNIQUE INDEX projects_one_per_lead ON app.projects(tenant_id, source_lead_id) WHERE source_lead_id IS NOT NULL;

-- Who works on a project. People who do not see every project see the ones they are on (P1-Q6).
CREATE TABLE app.project_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('lead','member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, project_id, user_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app.memberships(tenant_id, user_id)
);
CREATE INDEX project_members_user_idx ON app.project_members(tenant_id, user_id);

-- The property a project is at must belong to the project's client.
CREATE FUNCTION app.project_property_of_client() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM app.properties p
        WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.property_id AND p.client_id = NEW.client_id) THEN
    RAISE EXCEPTION 'The property does not belong to the client of the project'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_property_of_client';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER projects_property_of_client BEFORE INSERT OR UPDATE OF client_id, property_id ON app.projects
  FOR EACH ROW EXECUTE FUNCTION app.project_property_of_client();

-- Deleting a lead does not take its project along: the project forgets where it came from.
CREATE FUNCTION app.lead_forget_in_projects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.projects SET source_lead_id = NULL WHERE tenant_id = OLD.tenant_id AND source_lead_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER leads_forget_in_projects BEFORE DELETE ON app.leads
  FOR EACH ROW EXECUTE FUNCTION app.lead_forget_in_projects();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects','project_members'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;
