-- 0021: catalogue and rate card (PRD M7, Phase 2 S4). An item is something a firm sells or builds with: a module
-- (wardrobe, base unit), a material, a finish, hardware, an accessory, a service (civil, electrical, false ceiling)
-- or an appliance. How it is priced says how a quote line for it is worked out (by area, by running length, per
-- unit, as a lump sum, or by a formula). Its price is not on the item: it is in a price list, which belongs to a
-- currency and a period, so that last year's quote keeps last year's rate. Rates are in minor units per unit.
CREATE TABLE app.catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  code text CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),   -- the firm's own short code, if it uses one
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN
    ('module','material','finish','hardware','accessory','service','appliance')),
  description text CHECK (length(description) <= 2000),
  pricing text NOT NULL CHECK (pricing IN ('area','running_length','unit','lump_sum','formula')),
  unit text NOT NULL CHECK (unit ~ '^[a-z][a-z0-9_]{0,19}$'),      -- a key the screens translate: sqft, sqm, rft, m, no, ls
  measure text CHECK (measure IN ('W*H','W*D','H*D','W*H*D')),     -- area items: which measurements multiply
  formula text CHECK (length(formula) <= 200),                     -- formula items: the amount over W, H, D, qty, rate
  tax_code text CHECK (length(tax_code) <= 20),                    -- HSN or SAC in India, a VAT category elsewhere
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20), -- words the quote warnings look for (granite, civil)
  active boolean NOT NULL DEFAULT true,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,
    coalesce(name,'') || ' ' || coalesce(code,'') || ' ' || coalesce(description,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT catalog_items_formula CHECK ((pricing = 'formula') = (formula IS NOT NULL)),
  CONSTRAINT catalog_items_measure CHECK (measure IS NULL OR pricing = 'area')
);
CREATE UNIQUE INDEX catalog_items_code_idx ON app.catalog_items(tenant_id, lower(code)) WHERE code IS NOT NULL;
CREATE INDEX catalog_items_list_idx ON app.catalog_items(tenant_id, category, lower(name));
CREATE INDEX catalog_items_search_idx ON app.catalog_items USING gin(search);

CREATE TABLE app.price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  region text CHECK (length(region) <= 60),                       -- where the list applies, in the firm's own words
  valid_from date NOT NULL,
  valid_to date,                                                  -- NULL: until a newer list takes over
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT price_lists_period CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX price_lists_name_idx ON app.price_lists(tenant_id, lower(name));
CREATE INDEX price_lists_valid_idx ON app.price_lists(tenant_id, currency, valid_from DESC) WHERE active;

CREATE TABLE app.price_list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  price_list_id uuid NOT NULL,
  catalog_item_id uuid NOT NULL,
  sell_minor bigint NOT NULL CHECK (sell_minor >= 0),             -- what the client is charged per unit
  cost_minor bigint CHECK (cost_minor >= 0),                      -- what it costs the firm per unit, when known
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, price_list_id, catalog_item_id),
  FOREIGN KEY (tenant_id, price_list_id) REFERENCES app.price_lists(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX price_list_items_item_idx ON app.price_list_items(tenant_id, catalog_item_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalog_items','price_lists','price_list_items'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app
                      USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()',
                   t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;
