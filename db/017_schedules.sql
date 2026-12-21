-- One weekly schedule per location, and one independent mobile team.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS slot_minutes integer NOT NULL DEFAULT 30 CHECK(slot_minutes BETWEEN 10 AND 240),
 ADD COLUMN IF NOT EXISTS capacity integer NOT NULL DEFAULT 2 CHECK(capacity BETWEEN 1 AND 100);
CREATE TABLE IF NOT EXISTS home_schedule (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 hours jsonb NOT NULL, slot_minutes integer NOT NULL CHECK(slot_minutes BETWEEN 10 AND 240),
 capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 100)
);
ALTER TABLE availability_rules ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false;

-- Include historic rule IDs when counting occupancy after splitting or moving a window.
CREATE OR REPLACE FUNCTION schedule_rules(target uuid) RETURNS uuid[] LANGUAGE sql STABLE AS $$
 SELECT ARRAY(SELECT b.id FROM availability_rules a JOIN availability_rules b ON
   b.id=a.id OR (a.managed AND b.managed AND b.kind=a.kind AND b.weekday=a.weekday
    AND b.location_id IS NOT DISTINCT FROM a.location_id)
   WHERE a.id=target)
$$;

CREATE OR REPLACE FUNCTION sync_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 site uuid;
 modality text := 'domicilio';
 days text[] := ARRAY['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
 ranges text;
 part text;
 start_at time;
 finish_at time;
 keep_ids uuid[] := '{}';
 matched uuid;
 enabled boolean := true;
BEGIN
 IF TG_TABLE_NAME='locations' THEN
   site:=NEW.id; modality:='sede'; enabled:=NEW.active;
 END IF;
 -- Mark imported rules too, so their existing appointments still use capacity.
 UPDATE availability_rules SET managed=true WHERE kind=modality AND location_id IS NOT DISTINCT FROM site AND NOT managed;
 FOR day_index IN 0..6 LOOP
   ranges:=NEW.hours->>days[day_index+1];
   IF NOT enabled OR ranges IS NULL OR lower(ranges)='cerrado' THEN CONTINUE; END IF;
   FOREACH part IN ARRAY string_to_array(ranges,'/') LOOP
     start_at:=trim(split_part(part,'-',1))::time;
     finish_at:=trim(split_part(part,'-',2))::time;
     SELECT id INTO matched FROM availability_rules
       WHERE kind=modality AND location_id IS NOT DISTINCT FROM site AND weekday=day_index
       AND service_id IS NULL AND start_time=start_at AND end_time=finish_at
       AND slot_minutes=NEW.slot_minutes AND capacity=NEW.capacity
       ORDER BY active DESC,id LIMIT 1;
     IF matched IS NULL THEN
       INSERT INTO availability_rules(kind,location_id,weekday,start_time,end_time,slot_minutes,capacity,managed)
        VALUES(modality,site,day_index,start_at,finish_at,NEW.slot_minutes,NEW.capacity,true) RETURNING id INTO matched;
     ELSE
       UPDATE availability_rules SET active=true WHERE id=matched AND NOT active;
     END IF;
     keep_ids:=array_append(keep_ids,matched);
   END LOOP;
 END LOOP;
 UPDATE availability_rules SET active=false WHERE active AND kind=modality
   AND location_id IS NOT DISTINCT FROM site AND NOT(id=ANY(keep_ids));
 UPDATE appointment_offers o SET expires_at=now() FROM availability_rules r
   WHERE o.rule_id=r.id AND r.kind=modality AND r.location_id IS NOT DISTINCT FROM site
   AND NOT r.active AND o.redeemed_at IS NULL AND o.expires_at>now();
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS location_schedule_sync ON locations;
CREATE TRIGGER location_schedule_sync AFTER INSERT OR UPDATE OF hours,active,slot_minutes,capacity
 ON locations FOR EACH ROW EXECUTE FUNCTION sync_schedule();
DROP TRIGGER IF EXISTS home_schedule_sync ON home_schedule;
CREATE TRIGGER home_schedule_sync AFTER INSERT OR UPDATE OF hours,slot_minutes,capacity
 ON home_schedule FOR EACH ROW EXECUTE FUNCTION sync_schedule();

INSERT INTO home_schedule(hours,slot_minutes,capacity)
 SELECT coalesce(jsonb_object_agg(day_name,ranges),'{}'),coalesce(max(minutes),30),coalesce(max(cap),1)
 FROM (SELECT (ARRAY['domingo','lunes','martes','miércoles','jueves','viernes','sábado'])[weekday+1] AS day_name,
   string_agg(to_char(start_time,'HH24:MI')||'-'||to_char(end_time,'HH24:MI'),' / ' ORDER BY start_time) AS ranges,
   max(slot_minutes) AS minutes,max(capacity) AS cap
   FROM availability_rules WHERE active AND kind='domicilio' AND location_id IS NULL GROUP BY weekday) old_hours
 ON CONFLICT DO NOTHING;
UPDATE locations l SET hours=l.hours WHERE l.hours<>'{}'::jsonb AND NOT EXISTS
 (SELECT 1 FROM availability_rules WHERE location_id=l.id AND managed);
