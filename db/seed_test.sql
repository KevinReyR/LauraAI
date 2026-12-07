-- Datos ficticios exclusivos del número de pruebas. No utilizar con pacientes reales.
INSERT INTO locations (name,address,hours,is_test)
SELECT 'SEDE DEMO SAINSA','Dirección ficticia. No visitar.',
       '{"lunes":"08:00-12:00","martes":"08:00-12:00","miércoles":"08:00-12:00","jueves":"08:00-12:00","viernes":"08:00-12:00"}'::jsonb,true
WHERE NOT EXISTS (SELECT 1 FROM locations WHERE name='SEDE DEMO SAINSA');

INSERT INTO services (name,category,price_cop,duration_minutes,preparation,is_test)
SELECT 'DEMO: Hemograma piloto','clinico',25000,30,
       'Preparación ficticia. Consulte las instrucciones aprobadas por SAINSA antes de atender pacientes reales.',true
WHERE NOT EXISTS (SELECT 1 FROM services WHERE name='DEMO: Hemograma piloto');
INSERT INTO services (name,category,price_cop,duration_minutes,preparation,is_test)
SELECT 'DEMO: Perfil especializado piloto','especializado',72000,30,
       'Preparación ficticia. Consulte las instrucciones aprobadas por SAINSA.',true
WHERE NOT EXISTS (SELECT 1 FROM services WHERE name='DEMO: Perfil especializado piloto');
INSERT INTO services (name,category,price_cop,duration_minutes,preparation,is_test)
SELECT 'DEMO: Electrocardiograma piloto','electrocardiograma',45000,30,
       'Preparación ficticia. Consulte las instrucciones aprobadas por SAINSA.',true
WHERE NOT EXISTS (SELECT 1 FROM services WHERE name='DEMO: Electrocardiograma piloto');

INSERT INTO knowledge_documents (title,body,status,is_test)
SELECT 'DEMO: Preguntas frecuentes del piloto',
       'Este contenido es ficticio y se usa exclusivamente para probar el asistente. La sede y las tarifas de demostración no son información oficial de SAINSA. Si una consulta no se puede responder con contenido publicado, transfiera la conversación a Recepción.',
       'published',true
WHERE NOT EXISTS (SELECT 1 FROM knowledge_documents WHERE title='DEMO: Preguntas frecuentes del piloto');

INSERT INTO availability_rules (kind,location_id,weekday,start_time,end_time,slot_minutes,capacity)
SELECT 'sede',l.id,d.weekday,'08:00','12:00',30,2
FROM locations l CROSS JOIN generate_series(1,5) AS d(weekday)
WHERE l.name='SEDE DEMO SAINSA' AND NOT EXISTS (
  SELECT 1 FROM availability_rules r WHERE r.kind='sede' AND r.location_id=l.id AND r.weekday=d.weekday
);
INSERT INTO availability_rules (kind,weekday,start_time,end_time,slot_minutes,capacity)
SELECT 'domicilio',d.weekday,'08:00','11:00',30,1
FROM generate_series(1,5) AS d(weekday)
WHERE NOT EXISTS (SELECT 1 FROM availability_rules r WHERE r.kind='domicilio' AND r.weekday=d.weekday);

