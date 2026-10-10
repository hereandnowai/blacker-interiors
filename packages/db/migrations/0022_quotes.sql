-- 0022: quotes (PRD M8, Phase 2 S5). A quote belongs to a project and has a number of its own. What it says lives in
-- its versions: a version is one state of the document (its sections and lines, discounts, tax, terms, payment
-- schedule), and a change to a quote that has been issued makes a new version, so what a client was sent is never
-- rewritten. No figure is worked out in the database: the API computes every amount with `packages/calc` and keeps
-- the totals it last worked out on the version, for lists and for the record.
-- Measurements are stored in millimetres with three decimals (PRD 4.2); rates and amounts in minor units.
CREATE TABLE app.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  number text NOT NULL CHECK (number ~ '^[A-Za-z0-9][A-Za-z0-9/._-]{0,39}$'),
  title text CHECK (length(title) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  -- A project that has quotes cannot be removed from under them.
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id)
);
CREATE UNIQUE INDEX quotes_number_idx ON app.quotes(tenant_id, lower(number));
CREATE INDEX quotes_project_idx ON app.quotes(tenant_id, project_id, created_at DESC);

CREATE TABLE app.quote_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  quote_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','pending_approval','approved','issued','accepted','declined','expired','superseded')),
  issue_date date,                                              -- the date printed on the quote; rates are taken as of it
  valid_until date,
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  length_unit text NOT NULL REFERENCES ref.units(code),         -- the unit measurements are typed and shown in
  area_unit text NOT NULL REFERENCES ref.units(code),
  quantity_precision smallint NOT NULL DEFAULT 2 CHECK (quantity_precision BETWEEN 0 AND 6),
  rounding text NOT NULL DEFAULT 'none' CHECK (rounding IN ('none','unit')),
  tax jsonb NOT NULL DEFAULT '{"regime":"none"}'::jsonb CHECK (jsonb_typeof(tax) = 'object'),
  discount_kind text CHECK (discount_kind IN ('percent','amount')),
  discount_value numeric(20,4) CHECK (discount_value >= 0),
  schedule jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(schedule) = 'array'),
  terms jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(terms) = 'array'),
  materials jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(materials) = 'array'),
  reference text CHECK (length(reference) <= 60),               -- the reference printed on the quote ("216/4")
  plan_reference text CHECK (length(plan_reference) <= 60),     -- the reference on the floor plan it was made from
  notes text CHECK (length(notes) <= 5000),
  -- As last worked out by the engine:
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  payable_minor bigint NOT NULL DEFAULT 0 CHECK (payable_minor >= 0),
  warning_count integer NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, quote_id, version_no),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES app.quotes(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT quote_versions_discount CHECK ((discount_kind IS NULL) = (discount_value IS NULL)),
  CONSTRAINT quote_versions_validity CHECK (valid_until IS NULL OR issue_date IS NULL OR valid_until >= issue_date)
);

CREATE TABLE app.quote_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  version_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  serial integer CHECK (serial BETWEEN 0 AND 99999),            -- the number printed against the section, if any
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  discount_kind text CHECK (discount_kind IN ('percent','amount')),
  discount_value numeric(20,4) CHECK (discount_value >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, version_id, position),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.quote_versions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT quote_sections_discount CHECK ((discount_kind IS NULL) = (discount_value IS NULL))
);

CREATE TABLE app.quote_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  section_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  serial integer CHECK (serial BETWEEN 0 AND 99999),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  kind text NOT NULL CHECK (kind IN ('measured','count','running_length','lump_sum','formula')),
  width_mm numeric(14,3) CHECK (width_mm >= 0),
  height_mm numeric(14,3) CHECK (height_mm >= 0),
  depth_mm numeric(14,3) CHECK (depth_mm >= 0),
  measure text CHECK (measure IN ('W*H','W*D','H*D','W*H*D')),
  quantity numeric(14,3) CHECK (quantity >= 0),                 -- a count, or a quantity stated in place of the measured one
  unit text CHECK (unit ~ '^[a-z][a-z0-9_]{0,19}$'),
  rate_minor bigint CHECK (rate_minor >= 0),
  amount_minor bigint CHECK (amount_minor >= 0),                -- lump sums
  formula text CHECK (length(formula) <= 200),
  discount_kind text CHECK (discount_kind IN ('percent','amount')),
  discount_value numeric(20,4) CHECK (discount_value >= 0),
  tax_code text CHECK (length(tax_code) <= 20),
  catalog_item_id uuid,                                         -- the catalogue item the line was picked from, if any
  cost_minor bigint CHECK (cost_minor >= 0),                    -- what one unit cost the firm when the line was priced
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, section_id, position),
  FOREIGN KEY (tenant_id, section_id) REFERENCES app.quote_sections(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, catalog_item_id) REFERENCES app.catalog_items(tenant_id, id),
  CONSTRAINT quote_lines_discount CHECK ((discount_kind IS NULL) = (discount_value IS NULL))
);
CREATE INDEX quote_lines_item_idx ON app.quote_lines(tenant_id, catalog_item_id) WHERE catalog_item_id IS NOT NULL;

-- A catalogue item can be deleted while quotes still name it: the lines keep their words and figures and only
-- forget where they were picked from. (The foreign key would otherwise refuse; PostgreSQL 14 has no SET NULL for a
-- single column of a two-column key.)
CREATE FUNCTION app.catalog_item_forget_in_quotes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.quote_lines SET catalog_item_id = NULL
   WHERE tenant_id = OLD.tenant_id AND catalog_item_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER catalog_items_forget_in_quotes BEFORE DELETE ON app.catalog_items
  FOR EACH ROW EXECUTE FUNCTION app.catalog_item_forget_in_quotes();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotes','quote_versions','quote_sections','quote_lines'] LOOP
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
