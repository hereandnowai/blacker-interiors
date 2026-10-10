-- Contracts (PRD M9, Phase 4 S2). An accepted quote becomes a contract: a snapshot of what was agreed (the value
-- taken apart as the engine worked it out, and the payment schedule), which invoices are later raised against. The
-- quote's version is kept as the source; the figures are copied so that the contract stands on its own.
CREATE TABLE app.contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  quote_version_id uuid NOT NULL,                              -- the accepted version the value was taken from
  number text NOT NULL CHECK (length(btrim(number)) BETWEEN 1 AND 40),
  title text CHECK (length(title) <= 200),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','signed','cancelled')),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  -- The value as invoices will show it: taxable amount per rate, each tax, rounding, total (minor units).
  value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object'),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  schedule jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(schedule) = 'array'),
  retention_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (retention_percent BETWEEN 0 AND 100),
  sent_at timestamptz,
  sent_by uuid,
  signed_at timestamptz,
  signed_by_name text CHECK (length(signed_by_name) <= 200),    -- who signed for the client, as it was recorded
  signed_recorded_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES app.quotes(tenant_id, id),
  FOREIGN KEY (tenant_id, quote_version_id) REFERENCES app.quote_versions(tenant_id, id),
  CONSTRAINT contracts_signed CHECK ((status = 'signed') = (signed_at IS NOT NULL)),
  CONSTRAINT contracts_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX contracts_number_idx ON app.contracts(tenant_id, lower(number));
-- One contract in force per quote: a cancelled one makes room for another.
CREATE UNIQUE INDEX contracts_quote_idx ON app.contracts(tenant_id, quote_id) WHERE status <> 'cancelled';
CREATE INDEX contracts_project_idx ON app.contracts(tenant_id, project_id);

ALTER TABLE app.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.contracts TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.contracts TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER contracts_touch BEFORE UPDATE ON app.contracts
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.contracts TO designos_app, designos_platform;
