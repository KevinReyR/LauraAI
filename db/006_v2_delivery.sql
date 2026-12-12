-- Additive V2 contracts. V1 rows continue to use consumer_version=1.
ALTER TABLE appointment_offers ADD COLUMN IF NOT EXISTS consumer_version integer NOT NULL DEFAULT 1;
ALTER TABLE appointment_offers ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES conversations(id);
ALTER TABLE appointment_offers ADD COLUMN IF NOT EXISTS appointment_version timestamptz;
ALTER TABLE appointment_offers ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE appointment_offers ADD COLUMN IF NOT EXISTS coverage_zone_id uuid REFERENCES v2_coverage_zones(id);
CREATE INDEX IF NOT EXISTS appointment_offers_v2_pending_idx ON appointment_offers(conversation_id,expires_at)
  WHERE consumer_version=2 AND redeemed_at IS NULL;

ALTER TABLE result_notices ADD COLUMN IF NOT EXISTS consumer_version integer NOT NULL DEFAULT 1;
ALTER TABLE result_files ADD COLUMN IF NOT EXISTS protected_confirmed boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS v2_calendar_mappings (
  appointment_id uuid PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  event_id text NOT NULL,
  appointment_version timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS v2_reminder_policy (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  hours_before integer NOT NULL CHECK(hours_before BETWEEN 1 AND 168),
  approved_text text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO v2_reminder_policy(key,hours_before) VALUES
  ('advance',24),('near',2),('preparation',24)
ON CONFLICT(key) DO NOTHING;

CREATE TABLE IF NOT EXISTS v2_knowledge_index (
  document_id uuid NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  document_version integer NOT NULL,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  embedding double precision[],
  active boolean NOT NULL DEFAULT false,
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(document_id,document_version,chunk_index),
  CHECK(embedding IS NULL OR array_length(embedding,1)=1536)
);
CREATE INDEX IF NOT EXISTS v2_knowledge_index_text_idx ON v2_knowledge_index
  USING gin(to_tsvector('spanish',content)) WHERE active=true;
