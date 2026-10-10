-- Pictures of a design (PRD M4 and M5; Phase 3 V1). A designer's render of a room, later also a picture taken
-- from the 3D view or rendered by the app. The file is an attachment of the design like every other attached
-- file; this table says what the picture is called on its page of the deck (the room's name, in the firm's
-- words), where it comes in the order, and whether it goes into the deck at all. A row goes with its file and
-- with its design.
ALTER TABLE app.attachments DROP CONSTRAINT attachments_kind_check;
ALTER TABLE app.attachments ADD CONSTRAINT attachments_kind_check
  CHECK (kind IN ('contract_signed_copy','payment_proof','site_photo','site_item_photo','floor_plan_source',
                  'design_picture'));

CREATE TABLE app.design_pictures (
  -- The file's id in app.attachments.
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  design_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  in_deck boolean NOT NULL DEFAULT true,
  -- Where it came from: uploaded, taken from the 3D view, or rendered by the app.
  source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload','view','render')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, design_id) REFERENCES app.designs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, id) REFERENCES app.attachments(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX design_pictures_design ON app.design_pictures (tenant_id, design_id, position);

ALTER TABLE app.design_pictures ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.design_pictures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.design_pictures TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.design_pictures TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER design_pictures_touch BEFORE UPDATE ON app.design_pictures
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.design_pictures TO designos_app, designos_platform;
