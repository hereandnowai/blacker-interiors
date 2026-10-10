-- Goods received (PRD M11 "GRN, partial deliveries, returns"; Phase 5 S5). What arrived against a purchase order, in
-- one or several deliveries, and what was sent back to the vendor. Each line says how many packs of an order's
-- line; the stock ledger gets a movement for it (a receipt in, a return out), so that stock and what is still to
-- come always follow from what was received. A receipt is written once and is not changed: a mistake is put
-- right by a return or another receipt.
CREATE TABLE app.goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  number text NOT NULL CHECK (length(btrim(number)) BETWEEN 1 AND 16),
  kind text NOT NULL CHECK (kind IN ('receipt','return')),
  purchase_order_id uuid NOT NULL,
  location_id uuid NOT NULL,                                     -- where the goods went, or came back from
  received_on date NOT NULL,
  vendor_bill_number text CHECK (length(vendor_bill_number) <= 60), -- the vendor's own bill, for the accountant
  vendor_bill_date date,
  note text CHECK (length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES app.purchase_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES app.stock_locations(tenant_id, id)
);
CREATE UNIQUE INDEX goods_receipts_number_idx ON app.goods_receipts(tenant_id, lower(number));
CREATE INDEX goods_receipts_order_idx ON app.goods_receipts(tenant_id, purchase_order_id);

CREATE TABLE app.goods_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  goods_receipt_id uuid NOT NULL,
  purchase_order_line_id uuid NOT NULL,
  catalog_item_id uuid NOT NULL,
  packs numeric(14,3) NOT NULL CHECK (packs > 0),                 -- of the order line's pack
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),           -- in the item's own unit, by the engine
  stock_movement_id uuid NOT NULL,                               -- the line of the ledger it made
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, goods_receipt_id, purchase_order_line_id),
  FOREIGN KEY (tenant_id, goods_receipt_id) REFERENCES app.goods_receipts(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, purchase_order_line_id) REFERENCES app.purchase_order_lines(tenant_id, id),
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id),
  FOREIGN KEY (tenant_id, stock_movement_id) REFERENCES app.stock_movements(tenant_id, id)
);
CREATE INDEX goods_receipt_lines_order_line_idx ON app.goods_receipt_lines(tenant_id, purchase_order_line_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['goods_receipts','goods_receipt_lines'] LOOP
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

-- An order whose rest will not come is closed, with the reason.
ALTER TABLE app.purchase_orders DROP CONSTRAINT purchase_orders_status_check;
ALTER TABLE app.purchase_orders ADD CONSTRAINT purchase_orders_status_check
  CHECK (status IN ('draft','awaiting_approval','ordered','part_received','received','closed','cancelled'));
ALTER TABLE app.purchase_orders DROP CONSTRAINT purchase_orders_ordered;
ALTER TABLE app.purchase_orders ADD CONSTRAINT purchase_orders_ordered CHECK (
  status NOT IN ('ordered','part_received','received','closed')
  OR (ordered_at IS NOT NULL AND order_date IS NOT NULL));
ALTER TABLE app.purchase_orders
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN closed_by uuid,
  ADD COLUMN close_reason text CHECK (length(close_reason) <= 1000);
ALTER TABLE app.purchase_orders ADD CONSTRAINT purchase_orders_closed
  CHECK ((status = 'closed') = (closed_at IS NOT NULL));
