-- Stock (PRD M11; Phase 5 S2). Where materials are kept (a store, or the site of a project) and every movement of
-- them, as a ledger: a movement is written once and never changed, and what is on hand in a place is the sum of
-- its movements. A mistake is put right by another movement. Quantities are in the catalogue item's own unit,
-- exact, with three decimals.
CREATE TABLE app.stock_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('store','site')),
  project_id uuid,                                              -- a site is the site of one project
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  CONSTRAINT stock_locations_site CHECK ((kind = 'site') = (project_id IS NOT NULL))
);
CREATE UNIQUE INDEX stock_locations_name_idx ON app.stock_locations(tenant_id, lower(name)) WHERE kind = 'store';
CREATE UNIQUE INDEX stock_locations_project_idx ON app.stock_locations(tenant_id, project_id) WHERE kind = 'site';

CREATE TABLE app.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL,
  catalog_item_id uuid NOT NULL,
  -- What it was: stock found when counting starts, goods received, a return to the vendor, an issue to work,
  -- what came back from work, the two halves of a transfer, and a correction after a count.
  kind text NOT NULL CHECK (kind IN
    ('opening','receipt','vendor_return','issue','return','transfer_out','transfer_in','adjustment')),
  quantity numeric(14,3) NOT NULL CHECK (quantity <> 0),         -- more than nothing comes in, less goes out
  moved_on date NOT NULL,
  project_id uuid,                                              -- the project it was issued to or came back from
  transfer_id uuid,                                             -- the same on both halves of a transfer
  ref_type text CHECK (ref_type ~ '^[a-z][a-z_]{0,39}$'),         -- what caused it: goods_receipt, production_order...
  ref_id uuid,
  unit_cost_minor bigint CHECK (unit_cost_minor >= 0),            -- what one unit cost, when it came in at a price
  currency char(3) REFERENCES ref.currencies(code),
  note text CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES app.stock_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  CONSTRAINT stock_movements_direction CHECK (
    (kind IN ('opening','receipt','return','transfer_in') AND quantity > 0)
    OR (kind IN ('vendor_return','issue','transfer_out') AND quantity < 0)
    OR kind = 'adjustment'),
  CONSTRAINT stock_movements_transfer CHECK ((kind IN ('transfer_out','transfer_in')) = (transfer_id IS NOT NULL)),
  CONSTRAINT stock_movements_cost CHECK ((unit_cost_minor IS NULL) = (currency IS NULL))
);
CREATE INDEX stock_movements_place_idx ON app.stock_movements(tenant_id, location_id, catalog_item_id);
CREATE INDEX stock_movements_item_idx ON app.stock_movements(tenant_id, catalog_item_id, moved_on DESC, created_at DESC);
CREATE INDEX stock_movements_project_idx ON app.stock_movements(tenant_id, project_id) WHERE project_id IS NOT NULL;

-- The level below which a material is running low, over all places together. No row: no level is set.
CREATE TABLE app.stock_reorder_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  catalog_item_id uuid NOT NULL,
  reorder_level numeric(14,3) NOT NULL CHECK (reorder_level >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, catalog_item_id),
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_locations','stock_movements','stock_reorder_levels'] LOOP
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
