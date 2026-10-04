-- 0001: schemas, grants and reference data. Runs as designos_owner (migrations only; never used at runtime).
CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS app;
CREATE SCHEMA IF NOT EXISTS ref;

GRANT USAGE ON SCHEMA platform, app, ref TO designos_app, designos_platform;

-- Reference data: not tenant scoped, no RLS, read-only for runtime roles.
CREATE TABLE ref.currencies (
  code char(3) PRIMARY KEY,
  name text NOT NULL,
  minor_units smallint NOT NULL CHECK (minor_units BETWEEN 0 AND 4)
);
CREATE TABLE ref.countries (
  code char(2) PRIMARY KEY,
  name text NOT NULL,
  default_currency char(3) REFERENCES ref.currencies(code),
  ai_studio_excluded boolean NOT NULL DEFAULT false  -- EEA, CH, UK per Gemini API terms (ADR-0011)
);
CREATE TABLE ref.units (
  code text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('length','area')),
  to_base numeric(24,12) NOT NULL,  -- length: millimetres per unit; area: square millimetres per unit
  name text NOT NULL
);
GRANT SELECT ON ALL TABLES IN SCHEMA ref TO designos_app, designos_platform;

INSERT INTO ref.currencies(code, name, minor_units) VALUES
  ('INR','Indian Rupee',2),('AED','UAE Dirham',2),('SAR','Saudi Riyal',2),('GBP','Pound Sterling',2),
  ('USD','US Dollar',2),('EUR','Euro',2),('JPY','Japanese Yen',0),('KWD','Kuwaiti Dinar',3),
  ('BHD','Bahraini Dinar',3),('OMR','Omani Rial',3);
INSERT INTO ref.countries(code, name, default_currency, ai_studio_excluded) VALUES
  ('IN','India','INR',false),('AE','United Arab Emirates','AED',false),('SA','Saudi Arabia','SAR',false),
  ('US','United States','USD',false),('GB','United Kingdom','GBP',true),('DE','Germany','EUR',true),
  ('FR','France','EUR',true),('CH','Switzerland',NULL,true);
INSERT INTO ref.units(code, kind, to_base, name) VALUES
  ('mm','length',1,'millimetre'),('cm','length',10,'centimetre'),('m','length',1000,'metre'),
  ('in','length',25.4,'inch'),('ft','length',304.8,'foot'),
  ('sqm','area',1000000,'square metre'),('sqft','area',92903.04,'square foot');
