-- Reminders that an invoice is about to fall due, is due, or is overdue (PRD M10; P4-Q12; Phase 4 S7). They go to
-- staff who bill, never to the client. A reminder is filed under the invoice's project and names the invoice in
-- `detail` ("invoiceId") for the link. `last_reminder_on` keeps a reminder from being written twice on one day.
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_invoice CHECK
  (kind <> 'invoice_due' OR (project_id IS NOT NULL AND detail ? 'invoiceId'));
ALTER TABLE app.invoices ADD COLUMN last_reminder_on date;
