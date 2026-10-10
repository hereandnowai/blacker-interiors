-- Work on site (PRD M13; Phase 5 S8), fifth part: the handover pack (P5-Q16).
--
-- What is said at handover is kept per project: the day, the warranty notes and anything else to note. The pack
-- itself is a printed document like the others (kind `handover_pack` in `app.documents`, filed under the
-- project's id) and a zip of the project's documents and photos, which is put together when it is asked for.
CREATE TABLE app.project_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  handed_over_on date,
  warranty_notes text CHECK (length(warranty_notes) <= 4000),
  notes text CHECK (length(notes) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE app.project_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.project_handovers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.project_handovers TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.project_handovers TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER project_handovers_touch BEFORE UPDATE ON app.project_handovers
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.project_handovers TO designos_app, designos_platform;

ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note','change_order','purchase_order','handover_pack'));
