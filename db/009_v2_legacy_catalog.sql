-- Link the 18 published package records to V2 without copying or approving prices.
-- Their service IDs remain the sole price source and is_test remains unchanged.
INSERT INTO v2_packages(service_id)
SELECT id FROM services WHERE active=true AND name IN (
  'PREVENCION DE CANCER EN HOMBRES','SALUD FEMENINA','PRUEBA TOXICOLÓGICAS',
  'SALUD FEMENINA PLUS','SALUD MASCULINA','SALUD INFANTIL','SALUD INTEGRAL',
  'SALUD ÓSEA','SALUD RENAL','SALUD UROLÓGICA','SALUD SEXUAL',
  'RIESGO CARDIOVASCULAR','CONTROL PRENATAL','NEFELOMETRÍA',
  'SALUD HEPÁTICA','SALUD DE LA TIROIDES','PAQUETE SALUD DIGESTIVA',
  'PAQUETE SALUD REPRODUCTIVA'
) ON CONFLICT(service_id) DO NOTHING;

-- V1 published these before WF13 existed; enqueue the currently valid versions.
INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version)
SELECT 'knowledge.reindex','v2-knowledge:'||id||':'||version,
  jsonb_build_object('documentId',id,'version',version),2
FROM knowledge_documents
WHERE status='published' AND (valid_until IS NULL OR valid_until>=current_date)
  AND (category<>'preparation' OR clinical_approved=true)
ON CONFLICT(dedupe_key) DO NOTHING;
