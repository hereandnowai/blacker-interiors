-- The picture a floor plan is traced over (PRD M3; Phase 3 S4): the drawing as it was received, a JPEG or a PNG,
-- kept as an attachment of its plan like every other file that is attached to a record. One to a plan.
ALTER TABLE app.attachments DROP CONSTRAINT attachments_kind_check;
ALTER TABLE app.attachments ADD CONSTRAINT attachments_kind_check
  CHECK (kind IN ('contract_signed_copy','payment_proof','site_photo','site_item_photo','floor_plan_source'));
