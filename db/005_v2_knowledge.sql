ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general';
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS valid_until date;
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS clinical_approved boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS knowledge_documents_v2_search_idx ON knowledge_documents
  USING gin(to_tsvector('spanish',title||' '||body));
