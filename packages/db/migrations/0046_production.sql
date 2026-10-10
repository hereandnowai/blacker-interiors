-- Production (PRD M12; Phase 5 S6). A production order is a job on the factory floor for a project: what is made,
-- the stage it is at (cutting, edge banding, assembly, quality check, dispatch), who moved it when, and its cut
-- list. It can name the line of a contract's payment schedule that falls due when the goods are dispatched; the
-- people who bill are then told (P5-Q9). Materials issued for it are stock movements that name it
-- (`stock_movements.ref_type = 'production_order'`).
CREATE TABLE app.production_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  number text NOT NULL CHECK (length(btrim(number)) BETWEEN 1 AND 16),
  project_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  stage text NOT NULL DEFAULT 'planned'
    CHECK (stage IN ('planned','cutting','edge_banding','assembly','quality_check','dispatch','dispatched','cancelled')),
  due_on date,
  notes text CHECK (length(notes) <= 2000),
  -- The payment that falls due on dispatch: a line of the contract's schedule, counted from zero, with its
  -- label as it was when it was chosen.
  contract_id uuid,
  payment_line integer CHECK (payment_line BETWEEN 0 AND 99),
  payment_label text CHECK (length(payment_label) <= 200),
  started_at timestamptz,
  dispatched_at timestamptz,
  dispatched_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contract_id) REFERENCES app.contracts(tenant_id, id),
  CONSTRAINT production_orders_payment CHECK ((contract_id IS NULL) = (payment_line IS NULL)),
  CONSTRAINT production_orders_dispatched CHECK ((stage = 'dispatched') = (dispatched_at IS NOT NULL)),
  CONSTRAINT production_orders_cancelled CHECK ((stage = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX production_orders_number_idx ON app.production_orders(tenant_id, lower(number));
CREATE INDEX production_orders_project_idx ON app.production_orders(tenant_id, project_id);
CREATE INDEX production_orders_stage_idx ON app.production_orders(tenant_id, stage);

-- What is made.
CREATE TABLE app.production_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  production_order_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL CHECK (unit ~ '^[a-z][a-z0-9_]{0,19}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, production_order_id, position),
  FOREIGN KEY (tenant_id, production_order_id) REFERENCES app.production_orders(tenant_id, id) ON DELETE CASCADE
);

-- Every move from one stage to the next (or one step back, with the reason): who, and when (`created_at`).
CREATE TABLE app.production_stage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  production_order_id uuid NOT NULL,
  from_stage text NOT NULL,
  to_stage text NOT NULL,
  note text CHECK (length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, production_order_id) REFERENCES app.production_orders(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX production_stage_events_order_idx
  ON app.production_stage_events(tenant_id, production_order_id, created_at, id);

-- The cut list (P5-Q8): the parts to cut, in millimetres, and which of their edges are banded (the two long
-- ones and the two short ones).
CREATE TABLE app.cut_list_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  production_order_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  part text NOT NULL CHECK (length(btrim(part)) BETWEEN 1 AND 120),
  length_mm numeric(14,3) NOT NULL CHECK (length_mm > 0),
  width_mm numeric(14,3) NOT NULL CHECK (width_mm > 0),
  thickness_mm numeric(14,3) NOT NULL CHECK (thickness_mm > 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  material text NOT NULL CHECK (length(btrim(material)) BETWEEN 1 AND 120),
  band_long smallint NOT NULL DEFAULT 0 CHECK (band_long BETWEEN 0 AND 2),   -- how many of the two long edges
  band_short smallint NOT NULL DEFAULT 0 CHECK (band_short BETWEEN 0 AND 2), -- how many of the two short edges
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, production_order_id, position),
  FOREIGN KEY (tenant_id, production_order_id) REFERENCES app.production_orders(tenant_id, id) ON DELETE CASCADE
);

-- Materials issued for a production order are found by what the movement names.
CREATE INDEX stock_movements_ref_idx ON app.stock_movements(tenant_id, ref_type, ref_id) WHERE ref_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['production_orders','production_order_items','production_stage_events','cut_list_parts'] LOOP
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

-- Told to those who bill when a production order with a payment line is dispatched. Filed under the project; the
-- contract (where the invoice is raised) and the production order are named in `detail`.
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_dispatch CHECK
  (kind <> 'dispatch_payment_due' OR (project_id IS NOT NULL AND detail ? 'contractId' AND detail ? 'productionOrderId'));
