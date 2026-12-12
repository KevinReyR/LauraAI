-- Stage reminder content without enabling delivery. Enable only after Meta approves
-- the matching es_CO utility template and an isolated delivery succeeds.
UPDATE v2_reminder_policy
SET approved_text='Buen día. Te recordamos que tienes una cita con SAINSA IPS el {{1}} a las {{2}}, en modalidad {{3}}. Si necesitas reprogramarla o cancelarla, responde a este mensaje.',
    updated_at=now()
WHERE key IN ('advance','near') AND enabled=false AND approved_text='';
