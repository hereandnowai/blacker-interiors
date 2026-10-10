-- 0017: in-app notifications (PRD M15, Phase 1 S9). One row tells one person about one thing: a follow-up of theirs
-- that is due, a lead nobody has answered in time, a lead that was given to them, or a free-tier allowance of the
-- workspace that is nearly used up. The row keeps what the person was told (`subject`, `detail`) as it was at that
-- moment, so a later rename or reassignment does not change or reveal anything; the links to the lead, project and
-- activity are only for opening them, and the row goes when what it is about is deleted.
CREATE TABLE app.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,                                        -- who is told
  kind text NOT NULL
    CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning')),
  activity_id uuid,
  lead_id uuid,
  project_id uuid,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),  -- the lead's or project's name, or the allowance
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app.memberships(tenant_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, activity_id) REFERENCES app.activities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.leads(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT notifications_follow_up CHECK ((kind = 'follow_up_due') = (activity_id IS NOT NULL)),
  CONSTRAINT notifications_lead CHECK
    (kind NOT IN ('first_response_overdue','lead_assigned') OR lead_id IS NOT NULL),
  CONSTRAINT notifications_quota CHECK
    (kind <> 'quota_warning' OR (lead_id IS NULL AND project_id IS NULL))
);
-- The inbox: one person's notifications, newest first; and the count on the bell.
CREATE INDEX notifications_inbox_idx ON app.notifications(tenant_id, user_id, created_at DESC, id DESC);
CREATE INDEX notifications_unread_idx ON app.notifications(tenant_id, user_id) WHERE read_at IS NULL;

ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notifications TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.notifications TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER notifications_touch BEFORE UPDATE ON app.notifications
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.notifications TO designos_app, designos_platform;

-- A shared activity outlives a deleted project (0016 lets go of it first); its notification then points at the lead only.
CREATE OR REPLACE FUNCTION app.project_keep_lead_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.notifications n SET project_id = NULL
    FROM app.activities a
   WHERE n.tenant_id = OLD.tenant_id AND n.project_id = OLD.id AND n.lead_id IS NOT NULL
     AND a.tenant_id = n.tenant_id AND a.id = n.activity_id AND a.lead_id IS NOT NULL;
  UPDATE app.activities SET project_id = NULL
   WHERE tenant_id = OLD.tenant_id AND project_id = OLD.id AND lead_id IS NOT NULL;
  RETURN OLD;
END $$;
