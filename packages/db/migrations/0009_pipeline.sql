-- 0009: configurable lead pipeline (PRD M1, Phase 1 S3): stages, lost reasons, the stage of each lead and its history.
-- Every tenant starts with the PRD's stages. A starting stage or reason has a `key` and no `name`: the app shows it in the
-- user's language until the tenant renames it. Stages a tenant adds have a name and no key.
CREATE TABLE app.pipeline_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  key text CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  kind text NOT NULL DEFAULT 'open' CHECK (kind IN ('open','won','lost')),
  position integer NOT NULL CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key),
  CONSTRAINT pipeline_stages_position UNIQUE (tenant_id, position) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT pipeline_stages_label CHECK (key IS NOT NULL OR name IS NOT NULL)
);

CREATE TABLE app.lost_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  key text CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  position integer NOT NULL CHECK (position >= 0),
  active boolean NOT NULL DEFAULT true,       -- retired reasons stay on old leads but are no longer offered
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key),
  CONSTRAINT lost_reasons_label CHECK (key IS NOT NULL OR name IS NOT NULL)
);

ALTER TABLE app.leads
  ADD COLUMN stage_id uuid,
  ADD COLUMN lost_reason_id uuid,
  ADD CONSTRAINT leads_stage_fk FOREIGN KEY (tenant_id, stage_id) REFERENCES app.pipeline_stages(tenant_id, id),
  ADD CONSTRAINT leads_lost_reason_fk FOREIGN KEY (tenant_id, lost_reason_id) REFERENCES app.lost_reasons(tenant_id, id);
CREATE INDEX leads_tenant_stage_idx ON app.leads(tenant_id, stage_id);

-- Who moved a lead from which stage to which, and when. Append-only in practice; rows go with the lead.
CREATE TABLE app.lead_stage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL,
  from_stage_id uuid,
  to_stage_id uuid NOT NULL,
  lost_reason_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.leads(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, from_stage_id) REFERENCES app.pipeline_stages(tenant_id, id),
  FOREIGN KEY (tenant_id, to_stage_id) REFERENCES app.pipeline_stages(tenant_id, id),
  FOREIGN KEY (tenant_id, lost_reason_id) REFERENCES app.lost_reasons(tenant_id, id)
);
CREATE INDEX lead_stage_events_lead_idx ON app.lead_stage_events(tenant_id, lead_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pipeline_stages','lost_reasons','lead_stage_events'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;

-- The PRD's stages and a starter list of lost reasons, for a tenant that has none yet. Runs as the caller, so the
-- runtime role can only ever create them for its own tenant (row-level security checks the inserts).
CREATE FUNCTION app.create_default_pipeline(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.pipeline_stages WHERE tenant_id = p_tenant) THEN
    INSERT INTO app.pipeline_stages(tenant_id, key, kind, position)
    SELECT p_tenant, s.key, s.kind, s.ord - 1
      FROM unnest(
        ARRAY['new','contacted','site_visit_scheduled','site_visit_done','design_shared','quote_sent','negotiation','won','lost'],
        ARRAY['open','open','open','open','open','open','open','won','lost']
      ) WITH ORDINALITY AS s(key, kind, ord);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.lost_reasons WHERE tenant_id = p_tenant) THEN
    INSERT INTO app.lost_reasons(tenant_id, key, position)
    SELECT p_tenant, r.key, r.ord - 1
      FROM unnest(ARRAY['price','chose_another_firm','postponed','no_response','outside_service_area','other'])
           WITH ORDINALITY AS r(key, ord);
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION app.create_default_pipeline(uuid) TO designos_app, designos_platform;

-- Existing tenants get the defaults, and existing leads the stage that matches their status.
DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT id FROM platform.tenants LOOP
    PERFORM app.create_default_pipeline(t);
  END LOOP;
END $$;
UPDATE app.leads l
   SET stage_id = s.id
  FROM app.pipeline_stages s
 WHERE s.tenant_id = l.tenant_id
   AND s.key = CASE l.status WHEN 'won' THEN 'won' WHEN 'lost' THEN 'lost' ELSE 'new' END;
ALTER TABLE app.leads ALTER COLUMN stage_id SET NOT NULL;

-- A lead's status always follows the kind of its stage, and a lost reason only stays on a lost lead. A lead inserted
-- without a stage (web form, import) starts in the tenant's first open stage; the defaults are created if missing.
CREATE FUNCTION app.lead_follow_stage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stage_id IS NULL THEN
    PERFORM app.create_default_pipeline(NEW.tenant_id);
    SELECT id INTO STRICT NEW.stage_id FROM app.pipeline_stages
     WHERE tenant_id = NEW.tenant_id AND kind = 'open' ORDER BY position LIMIT 1;
  END IF;
  SELECT kind INTO STRICT NEW.status FROM app.pipeline_stages WHERE tenant_id = NEW.tenant_id AND id = NEW.stage_id;
  IF NEW.status <> 'lost' THEN NEW.lost_reason_id := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leads_follow_stage BEFORE INSERT OR UPDATE OF stage_id, status, lost_reason_id ON app.leads
  FOR EACH ROW EXECUTE FUNCTION app.lead_follow_stage();
