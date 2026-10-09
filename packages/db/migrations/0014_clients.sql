-- 0014: clients, their contacts and their properties (PRD M2, Phase 1 S7). A client is a person or a company the firm
-- works for. Contacts are the people to talk to (for a company: its staff; for a person: a spouse, an architect).
-- Properties are the homes or premises the work is for; projects (S8) hang off a property.
CREATE TABLE app.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'individual' CHECK (kind IN ('individual','company')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),          -- E.164, normalised by the API with the tenant's country
  email text CHECK (email = lower(email) AND length(email) <= 254),
  notes text CHECK (length(notes) <= 5000),
  owner_user_id uuid,                                          -- who looks after this client
  source_lead_id uuid,                                         -- the lead it came from, when it came from one
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,
    coalesce(name,'') || ' ' || coalesce(phone,'') || ' ' || coalesce(email,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app.memberships(tenant_id, user_id),
  FOREIGN KEY (tenant_id, source_lead_id) REFERENCES app.leads(tenant_id, id)
);
CREATE INDEX clients_tenant_created_idx ON app.clients(tenant_id, created_at DESC, id DESC);
CREATE INDEX clients_tenant_owner_idx ON app.clients(tenant_id, owner_user_id);
CREATE INDEX clients_search_idx ON app.clients USING gin(search);

CREATE TABLE app.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  role text CHECK (length(role) <= 80),                        -- free text: "Architect", "Spouse", "Facilities manager"
  phone text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  email text CHECK (email = lower(email) AND length(email) <= 254),
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES app.clients(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX contacts_client_idx ON app.contacts(tenant_id, client_id, created_at);
-- At most one main contact per client.
CREATE UNIQUE INDEX contacts_one_primary ON app.contacts(tenant_id, client_id) WHERE is_primary;

CREATE TABLE app.properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  label text CHECK (length(label) <= 120),                     -- what the firm calls it: "Anna Nagar flat"
  property_type text CHECK (property_type IN
    ('apartment','villa','independent_house','office','retail','hospitality','other')),
  configuration text CHECK (length(configuration) <= 60),      -- free text, e.g. "3BHK"
  address_line1 text CHECK (length(address_line1) <= 200),
  address_line2 text CHECK (length(address_line2) <= 200),
  locality text CHECK (length(locality) <= 120),
  city text CHECK (length(city) <= 120),
  region text CHECK (length(region) <= 120),                   -- state or emirate
  postal_code text CHECK (length(postal_code) <= 20),
  country char(2) CHECK (country ~ '^[A-Z]{2}$'),              -- ISO 3166-1 alpha-2
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),   -- the spot on the map (WGS 84, never floats)
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  notes text CHECK (length(notes) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES app.clients(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT properties_coordinates CHECK ((latitude IS NULL) = (longitude IS NULL)),
  -- A property has to say something about where or what it is.
  CONSTRAINT properties_not_empty CHECK (coalesce(label, address_line1, locality, city) IS NOT NULL)
);
CREATE INDEX properties_client_idx ON app.properties(tenant_id, client_id, created_at);

-- Deleting a lead must not take its client with it, nor be blocked by it: the client simply forgets where it came
-- from. (A trigger rather than ON DELETE SET NULL, which on a two-column key would try to clear the tenant as well.)
CREATE FUNCTION app.lead_forget_in_clients() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.clients SET source_lead_id = NULL WHERE tenant_id = OLD.tenant_id AND source_lead_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER leads_forget_in_clients BEFORE DELETE ON app.leads
  FOR EACH ROW EXECUTE FUNCTION app.lead_forget_in_clients();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients','contacts','properties'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON app.%I TO designos_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format('CREATE POLICY platform_all ON app.%I TO designos_platform USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO designos_app, designos_platform', t);
  END LOOP;
END $$;
