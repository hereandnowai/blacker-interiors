-- Requests for prices (PRD M11 "RFQs"; Phase 5 S4). A request lists what is needed (catalogue items, in their own
-- unit); it is sent to several vendors; each vendor's answer says the price of a pack and what a pack holds for
-- the lines it can supply. The answers are compared by what they come to for what is needed, and one of them is
-- made into a purchase order.
CREATE TABLE app.rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  number text NOT NULL CHECK (length(btrim(number)) BETWEEN 1 AND 16),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  project_id uuid,
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  needed_by date,
  notes text CHECK (length(notes) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id)
);
CREATE UNIQUE INDEX rfqs_number_idx ON app.rfqs(tenant_id, lower(number));
CREATE INDEX rfqs_project_idx ON app.rfqs(tenant_id, project_id) WHERE project_id IS NOT NULL;

CREATE TABLE app.rfq_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  rfq_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  catalog_item_id uuid NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),  -- the item's name when asked
  unit text NOT NULL CHECK (unit ~ '^[a-z][a-z0-9_]{0,19}$'),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),           -- what is needed, in the item's own unit
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_id, position),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES app.rfqs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id)
);

-- A vendor that was asked, and its answer once it has one.
CREATE TABLE app.rfq_vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  rfq_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','answered','declined')),
  answered_on date,
  lead_days integer CHECK (lead_days BETWEEN 0 AND 365),
  note text CHECK (length(note) <= 1000),
  purchase_order_id uuid,                                        -- the order that was made from this answer
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_id, vendor_id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES app.rfqs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, vendor_id) REFERENCES app.vendors(tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES app.purchase_orders(tenant_id, id)
);

CREATE TABLE app.rfq_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  rfq_vendor_id uuid NOT NULL,
  rfq_line_id uuid NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor >= 0),            -- of one pack, before tax
  pack_size numeric(14,3) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  pack_label text CHECK (length(pack_label) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, rfq_vendor_id, rfq_line_id),
  FOREIGN KEY (tenant_id, rfq_vendor_id) REFERENCES app.rfq_vendors(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, rfq_line_id) REFERENCES app.rfq_lines(tenant_id, id) ON DELETE CASCADE
);

-- A draft order made from an answer can be deleted: the answer then forgets it and another can be made. (A trigger
-- rather than ON DELETE SET NULL, which on a two-column key would try to clear the tenant as well.)
CREATE FUNCTION app.purchase_order_forget_in_rfqs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.rfq_vendors SET purchase_order_id = NULL
   WHERE tenant_id = OLD.tenant_id AND purchase_order_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER purchase_orders_forget_in_rfqs BEFORE DELETE ON app.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION app.purchase_order_forget_in_rfqs();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rfqs','rfq_lines','rfq_vendors','rfq_offers'] LOOP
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
