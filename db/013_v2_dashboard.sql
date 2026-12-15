-- One consultation per inbound message and explicitly recognized exam.
CREATE TABLE IF NOT EXISTS v2_exam_consultations (
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, service_id)
);
CREATE INDEX IF NOT EXISTS v2_exam_consultations_period_idx
  ON v2_exam_consultations(created_at DESC, service_id);
CREATE INDEX IF NOT EXISTS messages_dashboard_inbound_idx
  ON messages(created_at, conversation_id) WHERE direction='inbound';
