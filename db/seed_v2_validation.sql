-- Datos exclusivos del entorno aislado V2. No son tarifas ni zonas reales.
INSERT INTO v2_exams (service_id,code,home_eligible,preparation_approved)
SELECT s.id,'DEMO-HEMOGRAMA',true,false FROM services s
WHERE s.name='DEMO: Hemograma piloto'
ON CONFLICT (service_id) DO UPDATE SET home_eligible=true;

INSERT INTO v2_coverage_zones (municipality,neighborhood,fee_cents,active)
VALUES ('Municipio ficticio','Barrio ficticio',1200000,true)
ON CONFLICT (municipality,neighborhood) DO UPDATE
  SET fee_cents=EXCLUDED.fee_cents,active=true;
