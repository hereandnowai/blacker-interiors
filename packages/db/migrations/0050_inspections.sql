-- Work on site (PRD M13; Phase 5 S8), third part: inspections (P5-Q18).
--
-- A checklist is a list of points to look at, kept as a template per workspace. An inspection of a project is
-- started from one: each point then passes, fails or does not apply, with a note; a point that fails can become
-- a snag, which is what carries the photos and is followed until it is put right. An inspection is open while
-- it is being filled in, and done when whoever inspects says so. The sender may choose the id of a new
-- inspection, so that a phone that sends it twice starts one (P5-Q14).
CREATE TABLE app.inspection_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  points jsonb NOT NULL CHECK (jsonb_typeof(points) = 'array'),   -- the points, in order, as text
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX inspection_templates_name_idx ON app.inspection_templates(tenant_id, lower(name));

CREATE TABLE app.inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  inspected_on date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  notes text CHECK (length(notes) <= 2000),
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT inspections_done CHECK ((status = 'done') = (done_at IS NOT NULL))
);
CREATE INDEX inspections_project_idx ON app.inspections(tenant_id, project_id, inspected_on DESC);

CREATE TABLE app.inspection_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  inspection_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  point text NOT NULL CHECK (length(btrim(point)) BETWEEN 1 AND 300),
  result text CHECK (result IN ('pass','fail','na')),              -- null while it has not been looked at
  note text CHECK (length(note) <= 1000),
  snag_id uuid,                                                    -- the snag a failed point became
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, inspection_id, position),
  FOREIGN KEY (tenant_id, inspection_id) REFERENCES app.inspections(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, snag_id) REFERENCES app.site_items(tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inspection_templates','inspections','inspection_points'] LOOP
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
