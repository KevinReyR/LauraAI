-- V2 foundation. Additive only: V1 tables and consumers remain compatible.
CREATE TABLE IF NOT EXISTS conversation_state (
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id),
  current_intent text,
  pending_intents text[] NOT NULL DEFAULT '{}',
  conversation_stage text NOT NULL DEFAULT 'idle',
  selected_services uuid[] NOT NULL DEFAULT '{}',
  selected_packages uuid[] NOT NULL DEFAULT '{}',
  selected_patient_id uuid,
  quote_id uuid,
  appointment_id uuid REFERENCES appointments(id),
  selected_modality text CHECK (selected_modality IN ('sede','domicilio')),
  selected_location uuid REFERENCES locations(id),
  requested_date date,
  requested_time time,
  coverage_status text,
  pending_confirmation jsonb,
  missing_fields text[] NOT NULL DEFAULT '{}',
  last_interaction timestamptz NOT NULL DEFAULT now(),
  state_version bigint NOT NULL DEFAULT 1 CHECK (state_version > 0),
  conversation_mode text NOT NULL DEFAULT 'bot' CHECK (conversation_mode IN ('bot','human')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS processing_status text NOT NULL DEFAULT 'unprocessed';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS processing_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS processed_at timestamptz;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS processing_error text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS processing_token uuid;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS processing_locked_until timestamptz;
CREATE INDEX IF NOT EXISTS messages_processing_idx ON messages(processing_status, created_at)
  WHERE direction='inbound';

ALTER TABLE integration_outbox ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 100;
ALTER TABLE integration_outbox ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE integration_outbox ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE integration_outbox ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE integration_outbox ADD COLUMN IF NOT EXISTS external_id text;
CREATE INDEX IF NOT EXISTS integration_outbox_v2_claim_idx
  ON integration_outbox(status, priority, available_at, created_at);

CREATE TABLE IF NOT EXISTS v2_technical_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id text,
  workflow_name text NOT NULL,
  error_code text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_incidents_created_idx ON v2_technical_incidents(created_at DESC);
