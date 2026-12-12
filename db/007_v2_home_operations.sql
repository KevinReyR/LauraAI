-- A home visit consumes one logistics slot even when several patients are served.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS consumer_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS v2_home_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  requested_by uuid NOT NULL REFERENCES contacts(id),
  rule_id uuid NOT NULL REFERENCES availability_rules(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  coverage_zone_id uuid NOT NULL REFERENCES v2_coverage_zones(id),
  address text NOT NULL,
  travel_fee_cents bigint NOT NULL CHECK(travel_fee_cents>=0),
  status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled')),
  assigned_to uuid REFERENCES staff_users(id),
  assigned_by uuid REFERENCES staff_users(id),
  assigned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(ends_at>starts_at)
);
CREATE INDEX IF NOT EXISTS v2_home_visits_slot_idx ON v2_home_visits(rule_id,starts_at,status);
CREATE INDEX IF NOT EXISTS v2_home_visits_staff_idx ON v2_home_visits(assigned_to,starts_at,ends_at)
  WHERE status='confirmed' AND assigned_to IS NOT NULL;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS v2_home_visit_id uuid REFERENCES v2_home_visits(id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS v2_quote_id uuid REFERENCES v2_quotes(id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS v2_coverage_zone_id uuid REFERENCES v2_coverage_zones(id);
CREATE INDEX IF NOT EXISTS appointments_v2_home_visit_idx ON appointments(v2_home_visit_id);

CREATE TABLE IF NOT EXISTS v2_appointment_items (
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  quantity integer NOT NULL DEFAULT 1 CHECK(quantity BETWEEN 1 AND 20),
  unit_price_cents bigint NOT NULL CHECK(unit_price_cents>=0),
  PRIMARY KEY(appointment_id,service_id)
);
CREATE TABLE IF NOT EXISTS v2_home_visit_members (
  visit_id uuid NOT NULL REFERENCES v2_home_visits(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL UNIQUE REFERENCES appointments(id),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  quote_id uuid NOT NULL REFERENCES v2_quotes(id),
  service_total_cents bigint NOT NULL CHECK(service_total_cents>=0),
  travel_share_cents bigint NOT NULL CHECK(travel_share_cents>=0),
  total_cents bigint NOT NULL CHECK(total_cents=service_total_cents+travel_share_cents),
  PRIMARY KEY(visit_id,contact_id)
);
