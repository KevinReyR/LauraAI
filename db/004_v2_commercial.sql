-- Extend the existing services table. It remains the only price source.
CREATE TABLE IF NOT EXISTS v2_exams (
  service_id uuid PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  delivery_hours integer CHECK (delivery_hours IS NULL OR delivery_hours > 0),
  home_eligible boolean NOT NULL DEFAULT false,
  medical_order_required boolean NOT NULL DEFAULT false,
  preparation_approved boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_exam_synonyms (
  exam_id uuid NOT NULL REFERENCES v2_exams(service_id) ON DELETE CASCADE,
  synonym text NOT NULL,
  PRIMARY KEY(exam_id,synonym)
);
CREATE INDEX IF NOT EXISTS v2_exam_synonyms_search_idx ON v2_exam_synonyms(lower(synonym));

CREATE TABLE IF NOT EXISTS v2_packages (
  service_id uuid PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_package_components (
  package_id uuid NOT NULL REFERENCES v2_packages(service_id) ON DELETE CASCADE,
  exam_id uuid NOT NULL REFERENCES v2_exams(service_id),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  PRIMARY KEY(package_id,exam_id)
);

CREATE TABLE IF NOT EXISTS v2_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  conversation_id uuid REFERENCES conversations(id),
  modality text NOT NULL DEFAULT 'sede' CHECK (modality IN ('sede','domicilio')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','accepted','expired')),
  currency char(3) NOT NULL DEFAULT 'COP' CHECK (currency='COP'),
  version integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_quotes_contact_idx ON v2_quotes(contact_id,created_at DESC);
CREATE TABLE IF NOT EXISTS v2_quote_items (
  quote_id uuid NOT NULL REFERENCES v2_quotes(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents >= 0),
  PRIMARY KEY(quote_id,service_id)
);

CREATE TABLE IF NOT EXISTS v2_coverage_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  municipality text NOT NULL,
  neighborhood text NOT NULL,
  fee_cents bigint NOT NULL CHECK (fee_cents >= 0),
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(municipality,neighborhood)
);
CREATE UNIQUE INDEX IF NOT EXISTS v2_coverage_zone_name_idx
  ON v2_coverage_zones(lower(municipality),lower(neighborhood));
ALTER TABLE v2_quotes ADD COLUMN IF NOT EXISTS coverage_zone_id uuid REFERENCES v2_coverage_zones(id);
ALTER TABLE v2_quotes ADD COLUMN IF NOT EXISTS home_address text;
