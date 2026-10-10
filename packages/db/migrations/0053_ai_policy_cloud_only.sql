-- A workspace's AI policy after the owner closed Q32 on 2026-10-10 (Phase 3 S1): there are no local models, so
-- "local only" is no longer a policy. What is left: every approved cloud provider, Groq only, or off (manual).
-- No model and no provider is added, removed or re-ordered by this; the approved list is untouched.
UPDATE platform.tenants SET ai_policy = 'off' WHERE ai_policy = 'local_only';
ALTER TABLE platform.tenants DROP CONSTRAINT tenants_ai_policy_check;
ALTER TABLE platform.tenants
  ADD CONSTRAINT tenants_ai_policy_check CHECK (ai_policy IN ('on', 'groq_only', 'off'));
