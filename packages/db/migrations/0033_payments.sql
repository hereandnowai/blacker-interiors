-- Payments (PRD M10: manual "mark as paid" with proof, reconciliation by reference number; Phase 4 S6). One row is
-- money that arrived for an issued tax invoice: how much, how, on which day, and the reference the bank or the
-- payer's app gave it. Recording it gives it the next receipt number. A payment recorded by mistake is voided with
-- a reason, never removed: its receipt number stays used. The proof (a screenshot, a bank advice) is an attachment.
CREATE TABLE app.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  receipt_number text NOT NULL CHECK (length(btrim(receipt_number)) BETWEEN 1 AND 16),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL REFERENCES ref.currencies(code),
  method text NOT NULL CHECK (method IN ('upi','bank_transfer','cash','cheque','card','other')),
  reference text CHECK (length(btrim(reference)) BETWEEN 1 AND 100),
  paid_on date NOT NULL,
  notes text CHECK (length(notes) <= 1000),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text CHECK (length(void_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES app.invoices(tenant_id, id),
  CONSTRAINT payments_voided CHECK ((voided_at IS NULL) = (void_reason IS NULL))
);
CREATE UNIQUE INDEX payments_receipt_idx ON app.payments(tenant_id, lower(receipt_number));
CREATE INDEX payments_invoice_idx ON app.payments(tenant_id, invoice_id);
-- Finding a payment by the reference on a bank statement.
CREATE INDEX payments_reference_idx ON app.payments(tenant_id, lower(reference)) WHERE reference IS NOT NULL;

ALTER TABLE app.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.payments TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.payments TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER payments_touch BEFORE UPDATE ON app.payments
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.payments TO designos_app, designos_platform;

-- The proof of a payment is a file attached to it.
ALTER TABLE app.attachments DROP CONSTRAINT attachments_kind_check;
ALTER TABLE app.attachments ADD CONSTRAINT attachments_kind_check
  CHECK (kind IN ('contract_signed_copy','payment_proof'));
