-- Change orders (PRD M9; Phase 4 S8). After a contract is signed its value changes only through a change order:
-- work that is added and work that is taken off, each line with its amount as it was typed. What that does to the
-- contract's value is worked out by the engine with the contract's own tax and kept here (`amounts`, below nothing
-- when more is taken off than added). A change order is a draft until the client has agreed to it; recording that
-- (`signed`) is what changes the contract's value, and from then on the change order does not change.
CREATE TABLE app.change_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 9999),         -- counted per contract: CO-1, CO-2...
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed')),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  total_minor bigint NOT NULL,
  -- What the contract was worth just before and just after, once the change order is signed.
  value_before_minor bigint CHECK (value_before_minor >= 0),
  value_after_minor bigint CHECK (value_after_minor >= 0),
  signed_at timestamptz,
  signed_by_name text CHECK (length(signed_by_name) <= 200),    -- who agreed for the client, as it was recorded
  signed_recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, contract_id, seq),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES app.contracts(tenant_id, id),
  CONSTRAINT change_orders_signed CHECK (
    (status = 'signed') = (signed_at IS NOT NULL)
    AND (status = 'signed') = (signed_by_name IS NOT NULL)
    AND (status = 'signed') = (value_before_minor IS NOT NULL)
    AND (status = 'signed') = (value_after_minor IS NOT NULL)
  )
);
CREATE INDEX change_orders_project_idx ON app.change_orders(tenant_id, project_id);

ALTER TABLE app.change_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.change_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.change_orders TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.change_orders TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER change_orders_touch BEFORE UPDATE ON app.change_orders
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.change_orders TO designos_app, designos_platform;
