-- Floor plan intake (PRD M3; Phase 3 S3). A project's floor plans.
--
-- The plan itself is one JSON document in the shape of `packages/floorplan/schema/floorplan.schema.json`
-- (ADR-0005): walls, rooms, openings and fixtures in whole micrometres. The application checks it against that
-- schema before it is written; the database only keeps what it needs to list and to add up. The rooms are also
-- kept as rows, written again on every save, so that the estimate and the lists do not read the document
-- (ADR-0005). Lengths in these rows are millimetres with three decimals, which is a whole micrometre exactly.
-- Openings stay in the document: nothing asks for them as rows.
CREATE TABLE app.floor_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- What it was made from: a file that was uploaded, a drawing started blank, or a typed list of rooms.
  source_kind text NOT NULL CHECK (source_kind IN ('image', 'pdf', 'dxf', 'manual', 'form')),
  -- Only a plan a person has checked feeds an estimate or a deck. What AI read and nobody checked says so.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ai_unverified', 'verified')),
  verified_by uuid,
  verified_at timestamptz,
  schema_version integer NOT NULL CHECK (schema_version >= 1),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  -- The rooms added up (the carpet area), in square millimetres, worked out from the outlines on every save.
  area_mm2 numeric(24, 6) NOT NULL DEFAULT 0 CHECK (area_mm2 >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  CHECK ((status = 'verified') = (verified_at IS NOT NULL))
);
CREATE INDEX floor_plans_project ON app.floor_plans (tenant_id, project_id, created_at);

CREATE TABLE app.floor_plan_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  floor_plan_id uuid NOT NULL,
  -- The room's id inside the plan's document.
  room_key text NOT NULL CHECK (length(room_key) BETWEEN 1 AND 64),
  position integer NOT NULL CHECK (position >= 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  room_type text NOT NULL CHECK (length(room_type) BETWEEN 1 AND 40),
  -- From the outline, never from what the drawing states.
  area_mm2 numeric(24, 6) NOT NULL CHECK (area_mm2 >= 0),
  -- The size as the drawing or the form states it, where it does.
  stated_text text CHECK (length(stated_text) <= 100),
  stated_width_mm numeric(14, 3) CHECK (stated_width_mm > 0),
  stated_length_mm numeric(14, 3) CHECK (stated_length_mm > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, floor_plan_id, room_key),
  FOREIGN KEY (tenant_id, floor_plan_id) REFERENCES app.floor_plans(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX floor_plan_rooms_plan ON app.floor_plan_rooms (tenant_id, floor_plan_id, position);

ALTER TABLE app.floor_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.floor_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.floor_plans TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.floor_plans TO designos_platform USING (true) WITH CHECK (true);
ALTER TABLE app.floor_plan_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.floor_plan_rooms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.floor_plan_rooms TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.floor_plan_rooms TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER floor_plans_touch BEFORE UPDATE ON app.floor_plans
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER floor_plan_rooms_touch BEFORE UPDATE ON app.floor_plan_rooms
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.floor_plans, app.floor_plan_rooms TO designos_app, designos_platform;
