-- A change order is printed like a contract, for the client to sign (Phase 4 S8): one more kind of printed document.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note','change_order'));
