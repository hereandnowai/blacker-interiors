-- The design deck (PRD M5; Phase 3 S8): a design printed as a document for the client, on the letterhead, through
-- the same printer as every other document. It is filed under its design.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note','change_order','purchase_order','handover_pack',
                  'design_deck'));
