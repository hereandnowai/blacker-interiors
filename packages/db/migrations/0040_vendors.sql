-- Vendors (PRD M11; Phase 5 S1). Who a firm buys from, and what each one charges for the catalogue's materials,
-- finishes and hardware. A vendor's price is for one pack as the vendor sells it (a sheet, a box of 50), with how
-- many of the item's own unit are in that pack, so that vendors who sell in different packs can be compared. A new
-- price for a later day does not replace the old one: last month's purchase order keeps last month's price.
CREATE TABLE app.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  code text CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),   -- the firm's own short code, if it uses one
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  contact_name text CHECK (length(contact_name) <= 200),
  phone text CHECK (length(phone) <= 40),
  email text CHECK (length(email) <= 320),
  address text CHECK (length(address) <= 500),
  city text CHECK (length(city) <= 120),
  region text CHECK (length(region) <= 120),                     -- state or emirate: in India it decides which GST a purchase carries
  country char(2) CHECK (country ~ '^[A-Z]{2}$'),
  tax_number text CHECK (tax_number ~ '^[A-Z0-9]{5,20}$'),        -- GSTIN, TRN or VAT number
  payment_terms text CHECK (length(payment_terms) <= 500),
  notes text CHECK (length(notes) <= 2000),
  active boolean NOT NULL DEFAULT true,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,
    coalesce(name,'') || ' ' || coalesce(code,'') || ' ' || coalesce(contact_name,'') || ' ' || coalesce(city,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX vendors_name_idx ON app.vendors(tenant_id, lower(name));
CREATE UNIQUE INDEX vendors_code_idx ON app.vendors(tenant_id, lower(code)) WHERE code IS NOT NULL;
CREATE INDEX vendors_search_idx ON app.vendors USING gin(search);

CREATE TABLE app.vendor_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  catalog_item_id uuid NOT NULL,
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),            -- for one pack, before tax
  pack_size numeric(14,3) NOT NULL DEFAULT 1 CHECK (pack_size > 0), -- how many of the item's own unit one pack holds
  pack_label text CHECK (length(pack_label) <= 60),                -- "8 x 4 sheet", "box of 50"
  min_packs numeric(14,3) CHECK (min_packs > 0),                   -- the least the vendor sells at once
  lead_days integer CHECK (lead_days BETWEEN 0 AND 365),           -- days from order to delivery
  vendor_code text CHECK (length(vendor_code) <= 60),              -- what the vendor calls it
  valid_from date NOT NULL,
  note text CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, vendor_id, catalog_item_id, valid_from),
  FOREIGN KEY (tenant_id, vendor_id) REFERENCES app.vendors(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX vendor_prices_item_idx ON app.vendor_prices(tenant_id, catalog_item_id, valid_from DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendors','vendor_prices'] LOOP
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
