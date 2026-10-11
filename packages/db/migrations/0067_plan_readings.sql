-- Reading a floor plan's picture (Phase 3 S12 and S13; ADR-0011). A reading is one go at a picture: first, on
-- our own server, what is personal on it is found and covered (a name, a phone number, an e-mail or street
-- address, an identity number); only the covered copy may then be sent to AI to read the rooms. Where the first
-- step is unsure of itself a person looks before anything is sent. The picture as received is never sent.
CREATE TABLE app.plan_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  -- The floor plan whose picture is read (staff). A visitor's upload has none yet.
  floor_plan_id uuid,
  audience text NOT NULL CHECK (audience IN ('staff','visitor','client')),
  -- The picture as it was received: where it is kept, what it is, and which bytes it was.
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 500),
  source_type text NOT NULL CHECK (source_type IN ('image/jpeg','image/png')),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  -- The part the person kept, in fractions of the picture: {left, top, width, height}.
  crop jsonb,
  -- waiting: for the worker (to find, or after a person's say to cover). review: a person must look.
  -- ready: the covered copy is there. reading: AI was asked. read: the rooms are there. by_hand and failed:
  -- the rooms are typed by hand, with the reason.
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting','review','ready','reading','read','by_hand','failed')),
  -- The picture as it was worked on (turned, cropped, sized): boxes are in its pixels.
  width integer CHECK (width BETWEEN 1 AND 10000),
  height integer CHECK (height BETWEEN 1 AND 10000),
  prepared_key text CHECK (length(prepared_key) BETWEEN 1 AND 500),
  -- What the rules found, and what is covered in the end (a person may add and remove boxes).
  found jsonb NOT NULL DEFAULT '[]'::jsonb,
  boxes jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- How sure the reading of the text was, and why a person has to look, if so.
  confidence integer CHECK (confidence BETWEEN 0 AND 100),
  review_why text CHECK (review_why IN ('little_text','low_confidence','unsure_personal','dense_text')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  -- The only copy that may leave: where it is kept and which bytes it is.
  covered_key text CHECK (length(covered_key) BETWEEN 1 AND 500),
  covered_sha256 text CHECK (covered_sha256 ~ '^[0-9a-f]{64}$'),
  -- The AI job that was asked (app.ai_jobs); jobs are kept, so there is nothing to follow when one goes.
  ai_job_id uuid,
  -- What was read: the rooms, for a person to check.
  rooms jsonb,
  reason text CHECK (length(reason) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, floor_plan_id) REFERENCES app.floor_plans(tenant_id, id) ON DELETE CASCADE,
  -- Nothing may be on its way to AI, or back from it, without a covered copy.
  CONSTRAINT plan_readings_covered CHECK (status NOT IN ('ready','reading','read') OR covered_key IS NOT NULL),
  CONSTRAINT plan_readings_asked CHECK (status <> 'reading' OR ai_job_id IS NOT NULL)
);
CREATE INDEX plan_readings_plan ON app.plan_readings (tenant_id, floor_plan_id, created_at DESC);

ALTER TABLE app.plan_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.plan_readings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.plan_readings TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.plan_readings TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER plan_readings_touch BEFORE UPDATE ON app.plan_readings
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.plan_readings TO designos_app, designos_platform;
