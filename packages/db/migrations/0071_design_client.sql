-- A design is shown to the client and the client answers (PRD M6 "approval"; Phase 3 S9). Only a design that
-- was approved inside the firm can be shown. The client's answer is about the version that was shown; it stays
-- with the design when the design is opened again as its next version, so that whoever revises it reads what
-- the client asked for. Showing it again starts a new round: the earlier answer is cleared (the audit log
-- keeps every answer).
ALTER TABLE app.designs
  ADD COLUMN client_shared_at timestamptz,
  ADD COLUMN client_shared_by uuid,
  ADD COLUMN client_decision text CHECK (client_decision IN ('approved','changes_requested')),
  ADD COLUMN client_decided_at timestamptz,
  ADD COLUMN client_decision_version integer CHECK (client_decision_version >= 1),
  ADD COLUMN client_note text CHECK (length(client_note) <= 1000),
  ADD CONSTRAINT designs_client_shared CHECK (client_shared_at IS NULL OR status = 'approved'),
  ADD CONSTRAINT designs_client_decided CHECK (
    (client_decision IS NULL) = (client_decided_at IS NULL)
    AND (client_decision IS NULL) = (client_decision_version IS NULL)
    AND (client_decision IS NOT NULL OR client_note IS NULL));
CREATE INDEX designs_client_shared_idx ON app.designs (tenant_id, project_id) WHERE client_shared_at IS NOT NULL;
