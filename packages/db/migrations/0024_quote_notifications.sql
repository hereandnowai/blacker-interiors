-- Notifications about quotes (PRD M8 and M15, Phase 2 S7): a quote that waits for someone's approval, and the
-- decision on a quote one sent for approval. Both are filed under the quote's project, which is what removes them
-- with the project; the quote itself is named in `detail` ("quoteId") for the link, and `deleteQuote` removes them
-- with the quote.
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_quote CHECK
  (kind NOT IN ('quote_approval_requested','quote_decided') OR (project_id IS NOT NULL AND detail ? 'quoteId'));
-- Removing a quote removes what was said about it.
CREATE INDEX notifications_quote_idx ON app.notifications(tenant_id, (detail ->> 'quoteId'))
  WHERE kind IN ('quote_approval_requested','quote_decided');
