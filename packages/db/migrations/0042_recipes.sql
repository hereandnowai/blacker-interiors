-- Recipes (PRD M11 "material requirement from approved BOQ"; Phase 5 S3). What one unit of a catalogue item uses of
-- each material: one square foot of wardrobe uses so much plywood, laminate and so many hinges. The quantities of
-- an accepted quote times these, with the wastage on top, are what a job needs. A material is itself a catalogue
-- item; its quantity is in its own unit.
CREATE TABLE app.catalog_item_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  catalog_item_id uuid NOT NULL,                                 -- what is sold or built
  material_item_id uuid NOT NULL,                                -- what it uses
  per_unit numeric(14,4) NOT NULL CHECK (per_unit > 0),           -- of the material, for one unit of the item
  wastage_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (wastage_percent BETWEEN 0 AND 100),
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, catalog_item_id, material_item_id),
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, material_item_id) REFERENCES app.catalog_items(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT catalog_item_materials_other CHECK (catalog_item_id <> material_item_id)
);
CREATE INDEX catalog_item_materials_material_idx ON app.catalog_item_materials(tenant_id, material_item_id);

ALTER TABLE app.catalog_item_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.catalog_item_materials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.catalog_item_materials TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.catalog_item_materials TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER catalog_item_materials_touch BEFORE UPDATE ON app.catalog_item_materials
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.catalog_item_materials TO designos_app, designos_platform;
