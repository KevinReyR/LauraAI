ALTER TABLE contacts ALTER COLUMN phone_e164 DROP NOT NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_user_id text UNIQUE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contacts_whatsapp_identity_check') THEN
    ALTER TABLE contacts ADD CONSTRAINT contacts_whatsapp_identity_check
      CHECK (phone_e164 IS NOT NULL OR whatsapp_user_id IS NOT NULL);
  END IF;
END $$;
