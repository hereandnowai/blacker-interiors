-- Work on site (PRD M13; Phase 5 S8), fourth part: change requests and client visits.
--
-- A change request is a change the client or the site asks for, written down by anyone on the project (P5-Q17).
-- Whoever writes contracts turns it into a draft change order (Phase 4), which then takes its usual path, or
-- declines it with the reason. A visit is a day the client (or someone else) comes to the site: who comes, what
-- for, and afterwards what came of it (P5-Q15).
CREATE TABLE app.change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),                           -- counted per project: "Change request 2"
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  details text CHECK (length(details) <= 2000),
  asked_by text NOT NULL DEFAULT 'client' CHECK (asked_by IN ('client','site','design')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','declined')),
  change_order_id uuid,                                           -- the change order it became
  decided_at timestamptz,
  decided_by uuid,
  decline_reason text CHECK (length(decline_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id, seq),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, change_order_id) REFERENCES app.change_orders(tenant_id, id),
  CONSTRAINT change_requests_converted CHECK ((status = 'converted') = (change_order_id IS NOT NULL)),
  CONSTRAINT change_requests_declined CHECK (status <> 'declined' OR decline_reason IS NOT NULL)
);
CREATE INDEX change_requests_project_idx ON app.change_requests(tenant_id, project_id, status);

-- A draft change order can be deleted: the request it came from is then open again. (A trigger rather than
-- ON DELETE SET NULL, which on a two-column key would try to clear the tenant as well.)
CREATE FUNCTION app.change_order_free_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.change_requests
     SET change_order_id = NULL, status = 'open', decided_at = NULL, decided_by = NULL
   WHERE tenant_id = OLD.tenant_id AND change_order_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER change_orders_free_request BEFORE DELETE ON app.change_orders
  FOR EACH ROW EXECUTE FUNCTION app.change_order_free_request();

CREATE TABLE app.site_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  visit_on date NOT NULL,
  visit_time time,                                                -- on the workspace's clock; null for "some time that day"
  visitors text NOT NULL CHECK (length(btrim(visitors)) BETWEEN 1 AND 200),
  purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','cancelled')),
  outcome text CHECK (length(outcome) <= 2000),                   -- what came of it, or why it was cancelled
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX site_visits_project_idx ON app.site_visits(tenant_id, project_id, visit_on DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['change_requests','site_visits'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app
      USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I
      FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;
