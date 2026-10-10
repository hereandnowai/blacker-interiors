-- 0020: web push (PRD M15, Phase 1 S9 part 3b). A person may let one or more of their browsers show notifications;
-- each such browser is a subscription: an address at the browser vendor's push service and two keys. A push is tried
-- once: the worker claims a `pending` notification (`sending`), posts it to every subscription of its reader, and
-- records the outcome. What cannot be delivered soon is not worth delivering late, so nothing is retried.
ALTER TABLE app.notifications
  ADD COLUMN push_state text NOT NULL DEFAULT 'pending'
    CHECK (push_state IN ('pending','sending','sent','skipped','failed')),
  ADD COLUMN push_note text CHECK (length(push_note) <= 200),
  ADD COLUMN push_claimed_at timestamptz,
  ADD COLUMN pushed_at timestamptz,
  ADD CONSTRAINT notifications_pushed CHECK ((push_state = 'sent') = (pushed_at IS NOT NULL));
-- What was written before push existed is not pushed after the fact.
UPDATE app.notifications SET push_state = 'skipped', push_note = 'before_push';
CREATE INDEX notifications_push_queue_idx ON app.notifications(tenant_id, created_at)
  WHERE push_state IN ('pending','sending');

CREATE TABLE app.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  endpoint text NOT NULL CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 2000),
  p256dh text NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth text NOT NULL CHECK (length(auth) BETWEEN 16 AND 32),
  user_agent text CHECK (length(user_agent) <= 300),              -- which browser, so a person can tell them apart
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, user_id, endpoint),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app.memberships(tenant_id, user_id) ON DELETE CASCADE
);

ALTER TABLE app.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.push_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.push_subscriptions TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.push_subscriptions TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER push_subscriptions_touch BEFORE UPDATE ON app.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.push_subscriptions TO designos_app, designos_platform;
