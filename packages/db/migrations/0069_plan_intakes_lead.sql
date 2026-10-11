-- What a visitor sent on the plan page is shown on the lead it ended as (Phase 3 S14): looked up by the lead.
CREATE INDEX plan_intakes_lead ON app.plan_intakes (tenant_id, lead_id) WHERE lead_id IS NOT NULL;
