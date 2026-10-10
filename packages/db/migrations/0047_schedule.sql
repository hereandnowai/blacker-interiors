-- The project schedule (PRD M13 "Gantt schedule with dependencies and templates, baseline vs actual"; Phase 5
-- S7; P5-Q10). A project has tasks, each a number of working days, that depend on one another. The dates of the
-- plan are worked out by the engine and kept on the tasks; the baseline is the plan on the day it was agreed,
-- and stays; the actual dates are what really happened.
CREATE TABLE app.project_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  start_on date NOT NULL,                                        -- the project's first day
  baselined_at timestamptz,                                      -- when the plan was agreed
  baselined_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE app.schedule_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 0 AND 3650),   -- working days; 0 is a milestone
  not_before date,
  start_on date NOT NULL,                                        -- the plan as it stands now
  end_on date NOT NULL,
  baseline_start date,
  baseline_end date,
  actual_start date,
  actual_end date,
  notes text CHECK (length(notes) <= 1000),
  -- The payment that falls due when the task is finished: a line of a contract's schedule, counted from zero,
  -- with its label as it was when it was chosen.
  contract_id uuid,
  payment_line integer CHECK (payment_line BETWEEN 0 AND 99),
  payment_label text CHECK (length(payment_label) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contract_id) REFERENCES app.contracts(tenant_id, id),
  CONSTRAINT schedule_tasks_dates CHECK (end_on >= start_on),
  CONSTRAINT schedule_tasks_baseline CHECK ((baseline_start IS NULL) = (baseline_end IS NULL)),
  CONSTRAINT schedule_tasks_actual CHECK
    (actual_end IS NULL OR (actual_start IS NOT NULL AND actual_end >= actual_start)),
  CONSTRAINT schedule_tasks_payment CHECK ((contract_id IS NULL) = (payment_line IS NULL))
);
CREATE INDEX schedule_tasks_project_idx ON app.schedule_tasks(tenant_id, project_id, position);

-- "This task waits for that one", with a gap in working days.
CREATE TABLE app.schedule_dependencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  task_id uuid NOT NULL,
  depends_on_id uuid NOT NULL,
  gap_days integer NOT NULL DEFAULT 0 CHECK (gap_days BETWEEN 0 AND 365),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, task_id, depends_on_id),
  CHECK (task_id <> depends_on_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.schedule_tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, depends_on_id) REFERENCES app.schedule_tasks(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX schedule_dependencies_on_idx ON app.schedule_dependencies(tenant_id, depends_on_id);

-- A schedule to start from: tasks in order, each with its working days and the earlier tasks it waits for.
CREATE TABLE app.schedule_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  tasks jsonb NOT NULL CHECK (jsonb_typeof(tasks) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX schedule_templates_name_idx ON app.schedule_templates(tenant_id, lower(name));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_schedules','schedule_tasks','schedule_dependencies','schedule_templates'] LOOP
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

-- Told to those who bill when a task that names a payment line is finished. Filed under the project; the
-- contract (where the invoice is raised) and the task are named in `detail`.
ALTER TABLE app.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE app.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due'));
ALTER TABLE app.notification_preferences DROP CONSTRAINT notification_preferences_kind_check;
ALTER TABLE app.notification_preferences ADD CONSTRAINT notification_preferences_kind_check
  CHECK (kind IN ('follow_up_due','first_response_overdue','lead_assigned','quota_warning','quote_approval_requested','quote_decided','invoice_due','dispatch_payment_due','milestone_payment_due'));
ALTER TABLE app.notifications ADD CONSTRAINT notifications_milestone CHECK
  (kind <> 'milestone_payment_due' OR (project_id IS NOT NULL AND detail ? 'contractId' AND detail ? 'taskId'));
