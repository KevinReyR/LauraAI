CREATE TABLE IF NOT EXISTS staff_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('administracion','recepcion','gerencia','auxiliar')),
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  phone_e164 text NOT NULL UNIQUE,
  email text,
  identity_verified_at timestamptz,
  consent_form_date date,
  consent_verified_at timestamptz,
  consent_verified_by uuid REFERENCES staff_users(id),
  tags text[] NOT NULL DEFAULT '{}',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel = 'whatsapp'),
  mode text NOT NULL DEFAULT 'bot' CHECK (mode IN ('bot','human')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  assigned_to uuid REFERENCES staff_users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contact_id, channel)
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  external_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','document','system')),
  body text NOT NULL DEFAULT '',
  delivery_status text NOT NULL DEFAULT 'received',
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('clinico','especializado','electrocardiograma')),
  price_cop numeric(12,2) NOT NULL CHECK (price_cop >= 0),
  duration_minutes integer NOT NULL DEFAULT 30 CHECK (duration_minutes > 0),
  preparation text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  is_test boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text NOT NULL,
  hours jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  is_test boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  version integer NOT NULL DEFAULT 1,
  is_test boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('sede','domicilio')),
  service_id uuid REFERENCES services(id),
  location_id uuid REFERENCES locations(id),
  weekday integer NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time time NOT NULL,
  slot_minutes integer NOT NULL DEFAULT 30 CHECK (slot_minutes > 0),
  capacity integer NOT NULL DEFAULT 1 CHECK (capacity > 0),
  active boolean NOT NULL DEFAULT true,
  CHECK (end_time > start_time),
  CHECK (kind = 'domicilio' OR location_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  service_id uuid REFERENCES services(id),
  kind text NOT NULL CHECK (kind IN ('sede','domicilio')),
  location_id uuid REFERENCES locations(id),
  rule_id uuid NOT NULL REFERENCES availability_rules(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  calendar_event_id text,
  sync_state text NOT NULL DEFAULT 'pending' CHECK (sync_state IN ('pending','synced','failed')),
  address text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS appointments_slot_idx ON appointments(rule_id, starts_at, status);

CREATE TABLE IF NOT EXISTS appointment_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code char(6) NOT NULL UNIQUE,
  contact_id uuid NOT NULL REFERENCES contacts(id),
  appointment_id uuid REFERENCES appointments(id),
  service_id uuid REFERENCES services(id),
  rule_id uuid NOT NULL REFERENCES availability_rules(id),
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  redeemed_at timestamptz,
  fulfilled_appointment_id uuid REFERENCES appointments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS appointment_offers_contact_idx ON appointment_offers(contact_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS result_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  original_name text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  sha256 text NOT NULL,
  bytes bigint NOT NULL CHECK (bytes > 0),
  uploaded_by uuid NOT NULL REFERENCES staff_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS result_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','notified','requested','sent','failed')),
  created_by uuid NOT NULL REFERENCES staff_users(id),
  notified_at timestamptz,
  requested_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS result_notice_files (
  notice_id uuid NOT NULL REFERENCES result_notices(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES result_files(id),
  PRIMARY KEY (notice_id, file_id)
);

CREATE TABLE IF NOT EXISTS integration_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_outbox_pending_idx ON integration_outbox(status, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES staff_users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

