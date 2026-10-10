-- Purchase orders (PRD M11; Phase 5 S4). An order to a vendor for catalogue items, by the pack as the vendor sells
-- them. It is a draft while it is written; above the workspace's limit it waits for approval; once ordered it has
-- its number and does not change, and goods are received against it. Amounts are the engine's: each line's packs
-- times the price of a pack, and the tax taken apart as on an invoice.
CREATE TABLE app.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  number text CHECK (length(btrim(number)) BETWEEN 1 AND 16),     -- given when it is ordered
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','awaiting_approval','ordered','part_received','received','cancelled')),
  vendor_id uuid NOT NULL,
  project_id uuid,                                               -- what it is bought for, when it is for one project
  deliver_to uuid,                                               -- the store or site the goods go to
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  -- Which tax the purchase carries: the vendor in the buyer's state, in another, or charging none.
  tax_treatment text NOT NULL DEFAULT 'same_state' CHECK (tax_treatment IN ('same_state','other_state','none')),
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  expected_on date,
  notes text CHECK (length(notes) <= 2000),
  order_date date,
  details jsonb CHECK (jsonb_typeof(details) = 'object'),         -- who buys from whom, as the document says it
  requested_at timestamptz,
  requested_by uuid,
  returned_note text CHECK (length(returned_note) <= 1000),       -- why it was sent back instead of approved
  approved_at timestamptz,
  approved_by uuid,
  ordered_at timestamptz,
  ordered_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, vendor_id) REFERENCES app.vendors(tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, deliver_to) REFERENCES app.stock_locations(tenant_id, id),
  CONSTRAINT purchase_orders_numbered CHECK ((number IS NOT NULL) = (ordered_at IS NOT NULL)),
  CONSTRAINT purchase_orders_ordered CHECK (
    status NOT IN ('ordered','part_received','received') OR (ordered_at IS NOT NULL AND order_date IS NOT NULL)),
  CONSTRAINT purchase_orders_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX purchase_orders_number_idx ON app.purchase_orders(tenant_id, lower(number))
  WHERE number IS NOT NULL;
CREATE INDEX purchase_orders_vendor_idx ON app.purchase_orders(tenant_id, vendor_id);
CREATE INDEX purchase_orders_project_idx ON app.purchase_orders(tenant_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX purchase_orders_status_idx ON app.purchase_orders(tenant_id, status, created_at DESC);

CREATE TABLE app.purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  purchase_order_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  catalog_item_id uuid NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),  -- the item's name when ordered
  unit text NOT NULL CHECK (unit ~ '^[a-z][a-z0-9_]{0,19}$'),      -- the item's own unit when ordered
  pack_size numeric(14,3) NOT NULL DEFAULT 1 CHECK (pack_size > 0), -- how many of that unit one pack holds
  pack_label text CHECK (length(pack_label) <= 60),
  packs numeric(14,3) NOT NULL CHECK (packs > 0),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),            -- of one pack, before tax
  tax_rate numeric(5,2) CHECK (tax_rate BETWEEN 0 AND 100),        -- percent, when it is not the default rate
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),          -- packs times price, by the engine
  vendor_code text CHECK (length(vendor_code) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, purchase_order_id, position),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES app.purchase_orders(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id)
);
CREATE INDEX purchase_order_lines_item_idx ON app.purchase_order_lines(tenant_id, catalog_item_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_orders','purchase_order_lines'] LOOP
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

-- A purchase order is printed like the other documents.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note','change_order','purchase_order'));
