-- A render is done (Phase 3 V5; ADR-0013). A render takes from half a minute to some minutes, so the person who
-- asked for it is told when it is ready, or that it could not be made: in the app, and by e-mail or push if they
-- chose so. Filed under the project; the design is named in `detail`, and `detail.note` says how it went.
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due','render_done'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due','render_done'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_render CHECK
  (kind <> 'render_done' OR (project_id IS NOT NULL AND detail ? 'designId'));
