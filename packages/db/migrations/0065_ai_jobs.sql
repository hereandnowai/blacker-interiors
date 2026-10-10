-- AI jobs and what each call to a provider used (Phase 3 S11; PRD 7.4 to 7.7, ADR-0006, ADR-0011, ADR-0012).
-- The API records a job and what the router needs to decide who may answer it; only the Python AI worker runs it,
-- and writes the outcome back through the API. A job is never an error to a person: when nobody may or can answer,
-- it ends on the task's final path (manual, feature hidden, held for staff) with the reason.
CREATE TABLE app.ai_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  task text NOT NULL CHECK (task IN ('floorplan.read','text.generate','moderation.check')),
  -- Who started it: the router never lets a visitor or a client reach Google AI Studio.
  audience text NOT NULL CHECK (audience IN ('staff','visitor','client')),
  -- Where the person was (the country the edge reports), if known.
  actor_country text CHECK (actor_country ~ '^[A-Z]{2}$'),
  -- Whether the disclosure of what the free tiers do with content had been accepted when the job was asked for.
  consented boolean NOT NULL,
  prompt_version text NOT NULL CHECK (prompt_version ~ '^[a-z0-9-]+\.v[0-9]+$'),
  -- What the prompt is filled with. Never a file: pictures are fetched by the worker when it runs the job.
  input jsonb NOT NULL,
  -- Finds an answer that was already given to the same question (same task, prompt and content).
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  -- What the job is about, for the screen that asked (a floor plan, a design), if anything.
  subject_kind text CHECK (length(subject_kind) BETWEEN 1 AND 40),
  subject_id uuid,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','running','done','final','failed')),
  -- done: ok (the first model that could be asked answered), fallback (a later one), repaired (after one repair
  -- pass), cached (an earlier job's answer, no call made).
  outcome text CHECK (outcome IN ('ok','fallback','repaired','cached')),
  result jsonb,
  -- final: what the person is offered instead, and why nobody answered.
  final_path text CHECK (length(final_path) BETWEEN 1 AND 60),
  reason text CHECK (length(reason) BETWEEN 1 AND 60),
  -- Who answered. Model names are data here; which models may be called is decided by the allow-list alone.
  provider text CHECK (length(provider) BETWEEN 1 AND 40),
  model text CHECK (length(model) BETWEEN 1 AND 80),
  cached_from uuid,
  region_excluded boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error text CHECK (length(error) <= 500),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT ai_jobs_subject CHECK ((subject_kind IS NULL) = (subject_id IS NULL)),
  CONSTRAINT ai_jobs_done CHECK ((status = 'done') = (outcome IS NOT NULL)),
  CONSTRAINT ai_jobs_final CHECK ((status = 'final') = (final_path IS NOT NULL))
);
CREATE INDEX ai_jobs_recent ON app.ai_jobs (tenant_id, created_at DESC);
CREATE INDEX ai_jobs_same ON app.ai_jobs (tenant_id, task, input_hash) WHERE status = 'done';
-- What the worker looks through for the next job, across workspaces.
CREATE INDEX ai_jobs_open ON app.ai_jobs (status, created_at) WHERE status IN ('waiting','running');

ALTER TABLE app.ai_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ai_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.ai_jobs TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.ai_jobs TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER ai_jobs_touch BEFORE UPDATE ON app.ai_jobs
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.ai_jobs TO designos_app, designos_platform;

-- One row for every call the worker made to a provider for a job, as its metering saw it: who was asked, how
-- long it took, what it used and how it ended ("ok", or the kind of failure).
CREATE TABLE app.ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  task text NOT NULL CHECK (task IN ('floorplan.read','text.generate','moderation.check')),
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 40),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 80),
  prompt_version text NOT NULL CHECK (length(prompt_version) BETWEEN 1 AND 80),
  outcome text NOT NULL CHECK (length(outcome) BETWEEN 1 AND 40),
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  -- A call under the workspace's own key draws on its own allowance at the provider, not on the shared one.
  own_key boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  FOREIGN KEY (tenant_id, job_id) REFERENCES app.ai_jobs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ai_usage_recent ON app.ai_usage (tenant_id, created_at DESC);
CREATE INDEX ai_usage_job ON app.ai_usage (tenant_id, job_id);

ALTER TABLE app.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ai_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.ai_usage TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.ai_usage TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER ai_usage_touch BEFORE UPDATE ON app.ai_usage
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.ai_usage TO designos_app, designos_platform;
