-- 0010: activities and follow-ups on a lead (PRD M1, Phase 1 S4). One row is either something that happened (it has
-- `done_at`) or a follow-up still to do (it has `due_at` and no `done_at`); completing a follow-up sets `done_at` on the
-- same row, so the timeline shows when it was planned and when it was done. A note is never planned.
-- A site visit may carry its place: free text always, coordinates when the map was used (WGS 84, never floats).
CREATE TABLE app.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('call','note','meeting','site_visit','whatsapp','email')),
  summary text CHECK (length(summary) <= 5000),
  due_at timestamptz,
  done_at timestamptz,
  assignee_user_id uuid,                                        -- who has to do the follow-up
  location_text text CHECK (length(location_text) <= 300),
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  reminded_at timestamptz,                                      -- set by the worker when the reminder was raised
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.leads(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.memberships(tenant_id, user_id),
  CONSTRAINT activities_planned_or_done CHECK (due_at IS NOT NULL OR done_at IS NOT NULL),
  CONSTRAINT activities_note_not_planned CHECK (kind <> 'note' OR due_at IS NULL),
  CONSTRAINT activities_content CHECK (kind <> 'note' OR length(btrim(coalesce(summary, ''))) > 0),
  CONSTRAINT activities_coordinates CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT activities_place_on_visit CHECK
    (kind IN ('site_visit','meeting') OR (location_text IS NULL AND latitude IS NULL))
);
CREATE INDEX activities_lead_idx ON app.activities(tenant_id, lead_id, created_at DESC);
-- "My day": open follow-ups by person and due time.
CREATE INDEX activities_open_idx ON app.activities(tenant_id, assignee_user_id, due_at) WHERE done_at IS NULL;

ALTER TABLE app.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.activities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.activities TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.activities TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER activities_touch BEFORE UPDATE ON app.activities FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.activities TO designos_app, designos_platform;
