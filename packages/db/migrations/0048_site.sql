-- Work on site (PRD M13; Phase 5 S8), first part: the daily site log with photos, and attendance.
--
-- A site log is what was done on a project on one day: there is one per project and day, written by whoever is on
-- site; writing it again changes it (the audit log keeps what was there). Its photos are attachments of kind
-- `site_photo`. Attendance says who worked that day: each worker by name and trade, present, half a day or
-- absent; a daily rate can be noted, and nothing is paid or worked out from it (P5-Q12).
CREATE TABLE app.site_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  log_date date NOT NULL,
  work_done text NOT NULL CHECK (length(btrim(work_done)) BETWEEN 1 AND 4000),
  problems text CHECK (length(problems) <= 2000),
  plan_next text CHECK (length(plan_next) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id, log_date),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE app.site_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  work_date date NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  worker_name text NOT NULL CHECK (length(btrim(worker_name)) BETWEEN 1 AND 120),
  trade text CHECK (length(trade) <= 60),
  status text NOT NULL CHECK (status IN ('present','half_day','absent')),
  daily_rate_minor bigint CHECK (daily_rate_minor >= 0),          -- noted only; wages are not worked out
  currency char(3) REFERENCES ref.currencies(code),
  note text CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT site_attendance_rate CHECK ((daily_rate_minor IS NULL) = (currency IS NULL))
);
CREATE UNIQUE INDEX site_attendance_worker_idx
  ON app.site_attendance(tenant_id, project_id, work_date, lower(btrim(worker_name)));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_logs','site_attendance'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app
      USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I
      FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;

ALTER TABLE app.attachments DROP CONSTRAINT attachments_kind_check;
ALTER TABLE app.attachments ADD CONSTRAINT attachments_kind_check
  CHECK (kind IN ('contract_signed_copy','payment_proof','site_photo'));
