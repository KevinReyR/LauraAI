-- Safe, structured topic memory. The assistant never stores clinical content here.
ALTER TABLE conversation_state ADD COLUMN IF NOT EXISTS last_topic jsonb;
ALTER TABLE conversation_state ADD COLUMN IF NOT EXISTS last_topic_updated_at timestamptz;
