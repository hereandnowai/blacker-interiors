-- Invoices (PRD M10, Phase 4 S5). An invoice is raised against a milestone of a signed contract: a proforma to ask
-- for money, or a tax invoice. Its amounts are that milestone's share of the contract's value, shared out by the
-- engine so that all the milestones' invoices add up to the contract to the last minor unit. It starts as a draft
-- without a number; issuing it gives it the next number of its series and financial year, and keeps what the
-- document says about the firm, the client and how to pay (`details`) as it stood on that day.
CREATE TABLE app.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('tax_invoice','proforma')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','issued','part_paid','paid','credited','cancelled')),
  number text CHECK (length(btrim(number)) BETWEEN 1 AND 16),   -- given when it is issued; 16 is India's limit
  milestone_index integer NOT NULL CHECK (milestone_index >= 0),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 200),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  -- Taxable amount per rate, each tax, rounding and total, in minor units: the shape a contract's value has.
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  issue_date date,
  due_date date,
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  notes text CHECK (length(notes) <= 2000),
  issued_at timestamptz,
  issued_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES app.contracts(tenant_id, id),
  -- A draft has no number and no dates; everything after it has all three.
  CONSTRAINT invoices_issued CHECK
    ((status = 'draft') = (number IS NULL)
     AND (number IS NULL) = (issue_date IS NULL) AND (number IS NULL) = (issued_at IS NULL)),
  CONSTRAINT invoices_due CHECK (due_date IS NULL OR (issue_date IS NOT NULL AND due_date >= issue_date)),
  CONSTRAINT invoices_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- A number is used once in its series.
CREATE UNIQUE INDEX invoices_number_idx ON app.invoices(tenant_id, kind, lower(number)) WHERE number IS NOT NULL;
-- One invoice of a kind in force per milestone: a cancelled or credited one makes room for another.
CREATE UNIQUE INDEX invoices_milestone_idx ON app.invoices(tenant_id, contract_id, kind, milestone_index)
  WHERE status NOT IN ('cancelled','credited');
CREATE INDEX invoices_project_idx ON app.invoices(tenant_id, project_id);
CREATE INDEX invoices_due_idx ON app.invoices(tenant_id, due_date) WHERE status IN ('issued','part_paid');

ALTER TABLE app.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.invoices TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.invoices TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER invoices_touch BEFORE UPDATE ON app.invoices
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.invoices TO designos_app, designos_platform;
