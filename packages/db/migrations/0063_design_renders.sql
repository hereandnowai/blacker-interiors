-- Photo-like renders of a design (Phase 3 V5; ADR-0013). A render is asked for on a draft design from a place to
-- look from; the worker hands the scene as it was then to Blender and keeps the picture with the design's other
-- pictures. The scene is kept with the request, so what is rendered is what the designer saw when asking, and
-- its hash finds a picture that was already made of the same scene, view and quality.
CREATE TABLE app.design_renders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  design_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  quality text NOT NULL CHECK (quality IN ('draft','final')),
  -- What Blender is handed: the scene, and where the eye is and what it looks at.
  scene jsonb NOT NULL,
  camera jsonb NOT NULL,
  scene_hash text NOT NULL CHECK (scene_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','rendering','done','failed')),
  error text CHECK (length(error) <= 500),
  -- The design's picture that was made; it may be removed later like any picture.
  picture_id uuid,
  seconds integer CHECK (seconds >= 0),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, design_id) REFERENCES app.designs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX design_renders_design ON app.design_renders (tenant_id, design_id, created_at);
CREATE INDEX design_renders_hash ON app.design_renders (tenant_id, design_id, scene_hash);

ALTER TABLE app.design_renders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.design_renders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.design_renders TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.design_renders TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER design_renders_touch BEFORE UPDATE ON app.design_renders
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.design_renders TO designos_app, designos_platform;
