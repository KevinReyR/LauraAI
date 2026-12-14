-- SAINSA approved the 18 active package prices imported from its public catalog.
-- Do not approve inactive DEMO records or unrelated services.
UPDATE services s SET is_test=false,updated_at=now()
WHERE s.active=true AND s.is_test=true
  AND EXISTS (SELECT 1 FROM v2_packages p WHERE p.service_id=s.id)
  AND s.name IN (
    'PREVENCION DE CANCER EN HOMBRES','SALUD FEMENINA','PRUEBA TOXICOLÓGICAS',
    'SALUD FEMENINA PLUS','SALUD MASCULINA','SALUD INFANTIL','SALUD INTEGRAL',
    'SALUD ÓSEA','SALUD RENAL','SALUD UROLÓGICA','SALUD SEXUAL',
    'RIESGO CARDIOVASCULAR','CONTROL PRENATAL','NEFELOMETRÍA',
    'SALUD HEPÁTICA','SALUD DE LA TIROIDES','PAQUETE SALUD DIGESTIVA',
    'PAQUETE SALUD REPRODUCTIVA'
  );
