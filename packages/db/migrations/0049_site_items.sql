-- Work on site (PRD M13; Phase 5 S8), second part: the snag list and issues.
--
-- A snag is something that is not right in the work and has to be put right before handover: it is open, then
-- fixed by whoever is on site, then closed by whoever inspects (or opened again). An issue is something that
-- stands in the way of the work (a decision that is waited for, a delivery that did not come): it is open, then
-- closed. Both are kept in one table, since they are raised, shown, photographed and closed the same way. The
-- sender may choose the id, so that a phone that sends the same snag twice raises it once (P5-Q14).
CREATE TABLE app.site_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('snag','issue')),
  seq integer NOT NULL CHECK (seq > 0),                           -- counted per project and kind: "Snag 3"
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  details text CHECK (length(details) <= 2000),
  location text CHECK (length(location) <= 120),                  -- the room or place, for a snag
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  assigned_to text CHECK (length(assigned_to) <= 120),            -- who is to deal with it, in words
  due_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','fixed','closed')),
  fixed_at timestamptz,
  fixed_by uuid,
  fix_note text CHECK (length(fix_note) <= 1000),
  closed_at timestamptz,
  closed_by uuid,
  close_note text CHECK (length(close_note) <= 1000),
  reopened_at timestamptz,
  reopen_reason text CHECK (length(reopen_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id, kind, seq),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT site_items_fixed CHECK (status <> 'fixed' OR (kind = 'snag' AND fixed_at IS NOT NULL)),
  CONSTRAINT site_items_closed CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE INDEX site_items_project_idx ON app.site_items(tenant_id, project_id, kind, status);

ALTER TABLE app.site_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.site_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.site_items TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.site_items TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER site_items_touch BEFORE UPDATE ON app.site_items
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.site_items TO designos_app, designos_platform;

ALTER TABLE app.attachments DROP CONSTRAINT attachments_kind_check;
ALTER TABLE app.attachments ADD CONSTRAINT attachments_kind_check
  CHECK (kind IN ('contract_signed_copy','payment_proof','site_photo','site_item_photo'));
