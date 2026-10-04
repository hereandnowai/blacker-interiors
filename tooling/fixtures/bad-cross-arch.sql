CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX leads_name_trgm ON app.leads USING gin (name gin_trgm_ops);
