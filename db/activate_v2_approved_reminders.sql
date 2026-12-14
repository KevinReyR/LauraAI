BEGIN;
UPDATE v2_reminder_policy
SET enabled = true, hours_before = CASE key WHEN 'advance' THEN 24 ELSE 2 END,
    approved_text = 'Buen día. Te recordamos que tienes una cita con SAINSA IPS el {{1}} a las {{2}}, en modalidad {{3}}. Si necesitas reprogramarla o cancelarla, responde a este mensaje.',
    updated_at = now()
WHERE key IN ('advance', 'near');
UPDATE v2_reminder_policy SET enabled = false, updated_at = now()
WHERE key = 'preparation';
DO $$
BEGIN
  IF (SELECT count(*) FROM v2_reminder_policy WHERE enabled AND key IN ('advance','near')) <> 2
    OR EXISTS (SELECT 1 FROM v2_reminder_policy WHERE key='preparation' AND enabled) THEN
    RAISE EXCEPTION 'Reminder policy activation did not reach the expected state';
  END IF;
END $$;
COMMIT;
