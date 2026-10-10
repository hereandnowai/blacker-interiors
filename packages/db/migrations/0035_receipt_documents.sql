-- A receipt and a credit note are printed like an invoice (Phase 4 S6): two more kinds of printed document.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note'));
