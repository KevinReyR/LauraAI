ALTER TABLE contacts
 ADD COLUMN IF NOT EXISTS representation_required boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS representative_verified_at timestamptz,
 ADD COLUMN IF NOT EXISTS phone_review boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS consent_state text NOT NULL DEFAULT 'legacy'
 CHECK(consent_state IN ('legacy','pending','accepted','declined','revoking','revoked','verify')),
 ADD COLUMN IF NOT EXISTS consent_request uuid,
 ADD COLUMN IF NOT EXISTS consent_channel text,
 ADD COLUMN IF NOT EXISTS consent_actor uuid REFERENCES staff_users(id),
 ADD COLUMN IF NOT EXISTS consent_evidence text,
 ADD COLUMN IF NOT EXISTS consent_version text;

CREATE TABLE IF NOT EXISTS consent_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
 state text NOT NULL, channel text, actor uuid REFERENCES staff_users(id),
 recipient text, version text, evidence text, request_id uuid,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE consent_history ADD COLUMN IF NOT EXISTS prompt text;
CREATE INDEX IF NOT EXISTS consent_history_contact ON consent_history(contact_id,id DESC);

CREATE OR REPLACE FUNCTION communication_allowed(c contacts) RETURNS boolean
 LANGUAGE sql STABLE AS $$
 SELECT NOT c.phone_review AND (NOT c.representation_required OR c.representative_verified_at IS NOT NULL) AND (c.consent_state='accepted' OR
 (c.consent_state='legacy' AND c.consent_form_date IS NOT NULL AND c.consent_verified_at IS NOT NULL))
$$;

INSERT INTO consent_history(contact_id,state,channel,actor,recipient,evidence,recorded_at)
 SELECT id,'legacy','paper',consent_verified_by,phone_e164,consent_form_date::text,consent_verified_at
 FROM contacts c WHERE consent_verified_at IS NOT NULL AND consent_state='legacy'
 AND NOT EXISTS(SELECT 1 FROM consent_history h WHERE h.contact_id=c.id);

CREATE OR REPLACE FUNCTION consent_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164 THEN
   IF OLD.phone_e164 IS NOT NULL THEN NEW.whatsapp_user_id=NULL; END IF;
   NEW.identity_verified_at=NULL;
   NEW.representative_verified_at=NULL;
   NEW.phone_review=true;
   NEW.consent_request=NULL;
   NEW.consent_channel='phone';
   NEW.consent_actor=NULL;
   NEW.consent_evidence='number_changed';
   IF OLD.consent_state NOT IN ('revoking','revoked') THEN NEW.consent_state='verify'; END IF;
 END IF;
 IF (NEW.consent_state,NEW.consent_request,NEW.phone_e164,NEW.consent_evidence)
 IS DISTINCT FROM (OLD.consent_state,OLD.consent_request,OLD.phone_e164,OLD.consent_evidence) THEN
 IF NEW.consent_state<>'accepted' THEN
   UPDATE result_notices SET state='failed' WHERE contact_id=NEW.id AND state IN ('pending','notified','requested');
 END IF;
 INSERT INTO consent_history(contact_id,state,channel,actor,recipient,version,evidence,request_id)
 VALUES(NEW.id,NEW.consent_state,NEW.consent_channel,NEW.consent_actor,
 COALESCE(NEW.phone_e164,NEW.whatsapp_user_id),NEW.consent_version,NEW.consent_evidence,
 COALESCE(NEW.consent_request,OLD.consent_request));
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS contacts_consent_change ON contacts;
CREATE TRIGGER contacts_consent_change BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION consent_change();
