-- Quote versions and approval (PRD M8, Phase 2 S7).
--
-- A version moves from draft to issued, with a stop for approval when its discount is above what its author may
-- give, and ends as accepted, declined, expired or superseded. The columns below keep who moved it and when; the
-- audit log has the same events in full. The status values themselves were introduced with the table (0022).
ALTER TABLE app.quote_versions
  ADD COLUMN submitted_by uuid,                                   -- who sent it for approval
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN decided_by uuid,                                     -- who approved it or sent it back
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN decision_note text CHECK (length(decision_note) <= 1000),
  ADD COLUMN issued_by uuid,
  ADD COLUMN issued_at timestamptz,
  ADD COLUMN closed_by uuid,                                      -- who marked it accepted or declined; null when it expired
  ADD COLUMN closed_at timestamptz,                               -- accepted, declined, expired or superseded
  ADD COLUMN close_note text CHECK (length(close_note) <= 1000);

-- The expiry job looks for issued versions past their date.
CREATE INDEX quote_versions_expiry_idx ON app.quote_versions(valid_until) WHERE status = 'issued';

-- A section and a line keep the same key when the quote is saved again and when a version is copied into the next
-- one, so that two versions can be compared line by line even after a line was renamed or re-priced.
ALTER TABLE app.quote_sections ADD COLUMN lineage uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE app.quote_lines ADD COLUMN lineage uuid NOT NULL DEFAULT gen_random_uuid();
