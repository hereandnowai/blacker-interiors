-- The design studio (PRD M4; Phase 3 S6). A project's designs.
--
-- A design has a style, a palette, a budget tier and a brief, and room by room what was chosen: finishes,
-- lighting, ceiling, flooring and walls in the designer's words, and the modules and other catalogue items that
-- go into the room, each with its size and how many. It may stand on a floor plan, whose rooms it takes over; a
-- plan that a design stands on cannot be removed. A design is a draft, in review, or approved; opening an
-- approved design again makes its next version. Lengths are millimetres with three decimals.
CREATE TABLE app.designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  floor_plan_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  style text CHECK (style IN ('modern','contemporary','minimal','scandinavian','industrial',
                              'indian_contemporary','traditional','luxury','arabic_majlis')),
  budget_tier text NOT NULL DEFAULT 'standard' CHECK (budget_tier IN ('essential','standard','premium')),
  palette text[] NOT NULL DEFAULT '{}' CHECK (cardinality(palette) <= 8),
  brief text CHECK (length(brief) <= 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  submitted_by uuid,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (length(review_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, floor_plan_id) REFERENCES app.floor_plans(tenant_id, id)
);
CREATE INDEX designs_project ON app.designs (tenant_id, project_id, created_at);

CREATE TABLE app.design_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  design_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  -- The room's id in the floor plan the design stands on, when it came from there.
  room_key text CHECK (length(room_key) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  room_type text NOT NULL CHECK (length(room_type) BETWEEN 1 AND 40),
  finishes text CHECK (length(finishes) <= 500),
  lighting text CHECK (length(lighting) <= 500),
  ceiling text CHECK (length(ceiling) <= 500),
  flooring text CHECK (length(flooring) <= 500),
  walls text CHECK (length(walls) <= 500),
  notes text CHECK (length(notes) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, design_id) REFERENCES app.designs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX design_rooms_design ON app.design_rooms (tenant_id, design_id, position);

CREATE TABLE app.design_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  design_room_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  -- A catalogue item when it was picked from there; a line the designer typed has none.
  catalog_item_id uuid,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  width_mm numeric(14, 3) CHECK (width_mm > 0),
  height_mm numeric(14, 3) CHECK (height_mm > 0),
  depth_mm numeric(14, 3) CHECK (depth_mm > 0),
  quantity numeric(12, 3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, design_room_id) REFERENCES app.design_rooms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id)
);
CREATE INDEX design_items_room ON app.design_items (tenant_id, design_room_id, position);

ALTER TABLE app.designs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.designs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.designs TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.designs TO designos_platform USING (true) WITH CHECK (true);
ALTER TABLE app.design_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.design_rooms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.design_rooms TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.design_rooms TO designos_platform USING (true) WITH CHECK (true);
ALTER TABLE app.design_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.design_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.design_items TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.design_items TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER designs_touch BEFORE UPDATE ON app.designs
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER design_rooms_touch BEFORE UPDATE ON app.design_rooms
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
CREATE TRIGGER design_items_touch BEFORE UPDATE ON app.design_items
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.designs, app.design_rooms, app.design_items
  TO designos_app, designos_platform;
