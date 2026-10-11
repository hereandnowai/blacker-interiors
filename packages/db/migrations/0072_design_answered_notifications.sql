-- A client answered a design that was shown to them (Phase 3 S9). The person who showed it and the designer who
-- sent it for review are told: in the app, and by e-mail or push if they chose so. Filed under the project; the
-- design is named in `detail`, and `detail.note` is the answer ("approved" or "changes_requested").
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due','render_done','design_answered'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due','render_done','design_answered'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_design_answered CHECK
  (kind <> 'design_answered' OR (project_id IS NOT NULL AND detail ? 'designId'));
