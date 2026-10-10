-- Retention (PRD M10; P4-Q4; Phase 4 S6). A contract may hold back a percentage of every invoice until handover.
-- An invoice keeps its share of what is held back, worked out by the engine over all the milestones when it is
-- raised, so that the shares add up to the percentage of the contract. The tax invoice is still for the whole
-- amount; the held part simply falls due later, when the contract's retention is released.
ALTER TABLE app.invoices
  ADD COLUMN retention_minor bigint NOT NULL DEFAULT 0
    CHECK (retention_minor >= 0 AND retention_minor <= total_minor);
ALTER TABLE app.contracts
  ADD COLUMN retention_released_at timestamptz,
  ADD COLUMN retention_released_by uuid;
