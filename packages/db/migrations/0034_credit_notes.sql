-- Credit notes (PRD M10; Phase 4 S6). A credit note takes back an issued tax invoice, whole or in part, with the
-- same split between taxable amount and taxes as the invoice has (P4-Q9). It is issued the moment it is made: it
-- gets the next number of its own series, and it is never changed or removed afterwards. Its amounts are the
-- engine's, and negative: added to the invoice's they give what the invoice is still for.
CREATE TABLE app.credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  number text NOT NULL CHECK (length(btrim(number)) BETWEEN 1 AND 16),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  amounts jsonb NOT NULL CHECK (jsonb_typeof(amounts) = 'object'),
  total_minor bigint NOT NULL CHECK (total_minor < 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  issue_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES app.invoices(tenant_id, id)
);
CREATE UNIQUE INDEX credit_notes_number_idx ON app.credit_notes(tenant_id, lower(number));
CREATE INDEX credit_notes_invoice_idx ON app.credit_notes(tenant_id, invoice_id);

ALTER TABLE app.credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.credit_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.credit_notes TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.credit_notes TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER credit_notes_touch BEFORE UPDATE ON app.credit_notes
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.credit_notes TO designos_app, designos_platform;
