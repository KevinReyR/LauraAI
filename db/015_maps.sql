CREATE TABLE IF NOT EXISTS coverage_maps (
 revision serial PRIMARY KEY, published boolean NOT NULL, content jsonb NOT NULL,
 author uuid REFERENCES staff_users(id), created_at timestamptz DEFAULT now());
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS travel_cents bigint;
ALTER TABLE v2_coverage_zones ADD COLUMN IF NOT EXISTS map_revision integer REFERENCES coverage_maps(revision);
