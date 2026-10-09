-- 0011: first-response timer on a lead (PRD M1 "SLA timers", Phase 1 S4). `first_response_due_at` is set when the lead
-- is created, counted in the tenant's working hours (the application computes it from the working calendar). Leads that
-- existed before this migration have no timer. `first_response_at` is the earliest call, meeting, site visit, WhatsApp
-- chat or e-mail logged on the lead; a note is not a response. The worker stamps `first_response_alerted_at` when it
-- raises the "overdue" alert, so that the alert is raised once.
ALTER TABLE app.leads
  ADD COLUMN first_response_due_at timestamptz,
  ADD COLUMN first_response_at timestamptz,
  ADD COLUMN first_response_alerted_at timestamptz;
CREATE INDEX leads_awaiting_response_idx ON app.leads(tenant_id, first_response_due_at)
  WHERE first_response_at IS NULL AND first_response_due_at IS NOT NULL AND status = 'open';

-- Kept in the database so that every way of logging an activity (the app, an import, a later integration) counts.
-- Runs as the caller, so row-level security still confines the update to the caller's tenant.
CREATE FUNCTION app.activity_first_response() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.done_at IS NOT NULL AND NEW.kind <> 'note' THEN
    UPDATE app.leads
       SET first_response_at = NEW.done_at
     WHERE tenant_id = NEW.tenant_id AND id = NEW.lead_id
       AND (first_response_at IS NULL OR first_response_at > NEW.done_at);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER activities_first_response AFTER INSERT OR UPDATE OF done_at ON app.activities
  FOR EACH ROW EXECUTE FUNCTION app.activity_first_response();
