-- "Upload a plan, get an indicative deck" (PRD 8, the self-serve generator; Phase 3 S14). A row is one visitor's
-- go at it on a workspace's public page: their answer to the notice about AI, the plan they sent (as a reading,
-- covered before anything is read), the rooms as they confirmed or typed them, the style and budget tier they
-- chose, who they are, and what came of it: a lead in the pipeline and the "Indicative" deck. A visitor has no
-- account: they prove that a visit is theirs with a secret that only its hash is kept of.
CREATE TABLE app.plan_intakes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  locale text NOT NULL CHECK (locale IN ('en','ta','hi','ar')),
  -- Whether the visitor accepted that their covered plan is read by an AI service. Declined: they type the rooms.
  consent text NOT NULL CHECK (consent IN ('granted','declined')),
  -- Where the visitor was, as the edge reports it, for the router's region rule.
  actor_country text CHECK (actor_country ~ '^[A-Z]{2}$'),
  -- The reading of the plan they sent, if they sent one.
  reading_id uuid,
  -- The rooms as confirmed or typed (name, kind, two sizes as text), and how they came about.
  rooms jsonb,
  rooms_from text CHECK (rooms_from IN ('ai','typed')),
  style text CHECK (length(style) BETWEEN 1 AND 40),
  budget_tier text CHECK (budget_tier IN ('essential','standard','premium')),
  -- The range as it was worked out and shown, kept as shown.
  budget jsonb,
  lead_id uuid,
  document_id uuid,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, reading_id) REFERENCES app.plan_readings(tenant_id, id),
  CONSTRAINT plan_intakes_rooms CHECK ((rooms IS NULL) = (rooms_from IS NULL)),
  -- Finished means: a lead was made of it.
  CONSTRAINT plan_intakes_finished CHECK ((finished_at IS NULL) = (lead_id IS NULL))
);
CREATE INDEX plan_intakes_recent ON app.plan_intakes (tenant_id, created_at DESC);
CREATE INDEX plan_intakes_reading ON app.plan_intakes (tenant_id, reading_id) WHERE reading_id IS NOT NULL;

ALTER TABLE app.plan_intakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.plan_intakes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.plan_intakes TO designos_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY platform_all ON app.plan_intakes TO designos_platform USING (true) WITH CHECK (true);
CREATE TRIGGER plan_intakes_touch BEFORE UPDATE ON app.plan_intakes
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON app.plan_intakes TO designos_app, designos_platform;

-- The "Indicative" deck is a printed document like the others, filed under the visit it was made for.
ALTER TABLE app.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE app.documents ADD CONSTRAINT documents_kind_check
  CHECK (kind IN ('contract','invoice','receipt','credit_note','change_order','purchase_order','handover_pack',
                  'design_deck','indicative_deck'));
