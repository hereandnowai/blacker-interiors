-- 0018: notifications by e-mail, and each person's say in it (PRD M15, Phase 1 S9 part 2). The worker sends what is
-- `pending`: it claims a row (`sending`), sends, and records how it ended. A row whose send could not be tried or
-- failed for a passing reason goes back to `pending` and is tried again later, a few times; one that is too old to
-- matter, or that its reader does not want by e-mail, is `skipped` with the reason in `email_note`.
ALTER TABLE app.notifications
  ADD COLUMN email_state text NOT NULL DEFAULT 'pending'
    CHECK (email_state IN ('pending','sending','sent','skipped','failed')),
  ADD COLUMN email_note text CHECK (length(email_note) <= 200),
  ADD COLUMN email_attempts smallint NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
  ADD COLUMN email_claimed_at timestamptz,
  ADD COLUMN emailed_at timestamptz,
  ADD CONSTRAINT notifications_emailed CHECK ((email_state = 'sent') = (emailed_at IS NOT NULL));
-- What was written before e-mail existed is not sent after the fact.
UPDATE app.notifications SET email_state = 'skipped', email_note = 'before_email';
CREATE INDEX notifications_email_queue_idx ON app.notifications(tenant_id, created_at)
  WHERE email_state IN ('pending','sending');

-- One row per person and kind, only once they change something: no row means "yes" to every channel. The in-app
-- inbox has no switch; it is the record of what a person was told.
CREATE TABLE app.notification_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  kind text NOT NULL
    CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning')),
  email boolean NOT NULL DEFAULT true,
  push boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, user_id, kind),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app.memberships(tenant_id, user_id) ON DELETE CASCADE
);

ALTER TABLE app.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.notification_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notification_preferences TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.notification_preferences TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER notification_preferences_touch BEFORE UPDATE ON app.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.notification_preferences TO designos_app, designos_platform;
