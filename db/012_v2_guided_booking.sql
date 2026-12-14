ALTER TABLE conversation_state ADD COLUMN IF NOT EXISTS selected_coverage_zone_id uuid REFERENCES v2_coverage_zones(id);
ALTER TABLE conversation_state ADD COLUMN IF NOT EXISTS selected_address text;
ALTER TABLE conversation_state ADD COLUMN IF NOT EXISTS selected_patient_name text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS booking_name_confirmed_at timestamptz;

CREATE INDEX IF NOT EXISTS appointments_active_interval_idx
  ON appointments(rule_id,starts_at,ends_at) WHERE status='confirmed';
