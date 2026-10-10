-- 0016: activities on projects, and what happens to history when a lead becomes a project (PRD M2 "unified
-- timeline", Phase 1 S8). An activity now belongs to a lead, to a project, or to both: converting a lead puts its
-- activities on the new project as well, so the lead's page and the project's page show the same history, and what is
-- logged afterwards goes on the project only.
ALTER TABLE app.activities
  ALTER COLUMN lead_id DROP NOT NULL,
  ADD COLUMN project_id uuid,
  ADD CONSTRAINT activities_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES app.projects(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT activities_on_something CHECK (lead_id IS NOT NULL OR project_id IS NOT NULL);
CREATE INDEX activities_project_idx ON app.activities(tenant_id, project_id, created_at DESC)
  WHERE project_id IS NOT NULL;

-- History that two records share must not disappear when one of them is deleted: it stays with the other.
-- (Both foreign keys cascade, so the shared rows are let go of just before the delete.)
CREATE OR REPLACE FUNCTION app.lead_forget_in_projects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.projects SET source_lead_id = NULL WHERE tenant_id = OLD.tenant_id AND source_lead_id = OLD.id;
  UPDATE app.activities SET lead_id = NULL
   WHERE tenant_id = OLD.tenant_id AND lead_id = OLD.id AND project_id IS NOT NULL;
  RETURN OLD;
END $$;

CREATE FUNCTION app.project_keep_lead_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.activities SET project_id = NULL
   WHERE tenant_id = OLD.tenant_id AND project_id = OLD.id AND lead_id IS NOT NULL;
  RETURN OLD;
END $$;
CREATE TRIGGER projects_keep_lead_history BEFORE DELETE ON app.projects
  FOR EACH ROW EXECUTE FUNCTION app.project_keep_lead_history();
