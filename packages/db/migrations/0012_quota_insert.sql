-- 0012: the runtime role may open its own tenant's quota counters (PRD 4.5: every free-tier quota is metered per
-- tenant). Until now it could only read and update rows that the platform role had created; counters are per period
-- (for example one row per day), so the first use in a period has to create the row. Row-level security confines the
-- insert to the current tenant; platform-wide pools (tenant_id NULL) stay with the platform role.
GRANT INSERT ON platform.quota_counters TO designos_app;
CREATE POLICY quota_insert ON platform.quota_counters FOR INSERT TO designos_app
  WITH CHECK (tenant_id = app.current_tenant());
ALTER TABLE platform.quota_counters
  ADD CONSTRAINT quota_counters_non_negative CHECK (used >= 0 AND cap >= 0);
