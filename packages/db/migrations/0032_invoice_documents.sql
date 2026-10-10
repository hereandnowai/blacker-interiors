-- An invoice is printed like a contract (Phase 4 S5): one more kind of printed document.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check CHECK (kind IN ('contract','invoice'));
