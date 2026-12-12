# SAINSA IPS V2: estado verificable de la etapa 2

**Corte:** 11 de diciembre de 2026. Rama `codex/sainsa-v2`. Los cambios de esta rama no se han desplegado ni activado. El PR sigue en borrador.

## Implementado en la rama

- Hay 14 JSON V2 inactivos en `workflows/v2/`. WF-01 invoca WF-02 y este clasifica solicitudes administrativas con la credencial `OpenAi account` cuando corresponde; delega FAQ a WF-03, catálogo a WF-04, reservas a WF-05/06 y gestión de citas a WF-07. WF-05/06 también generan ofertas oficiales; WF-07 expone canje, cancelación y cambios confirmados; WF-09 prepara la solicitud de resultados; WF-10 encola recordatorios; WF-11 despacha eventos V2; WF-12 sincroniza Calendar; WF-13 indexa documentos; WF-08/14 conservan transferencia y observabilidad.
- El backend procesa cada mensaje reclamado y confirma en una sola transacción estado, auditoría, respuesta y evento outbox. El saludo cálido y las respuestas carecen del prefijo «PILOTO SAINSA». Los cambios explícitos de intención prevalecen sobre una reprogramación anterior.
- El catálogo distingue búsquedas ambiguas y exámenes inexistentes: el asistente pide elegir una opción sin cotizar ambas, o traslada a Recepción si no hay coincidencia aprobada. Una consulta de precio puede interrumpir una reserva; la fecha posterior reanuda la misma solicitud.
- `db/004_v2_commercial.sql` y `db/006_v2_delivery.sql` amplían servicios, paquetes, cotizaciones, cobertura, ofertas, mapeos Calendar, recordatorios y versiones de índice. Los servicios conservan una sola tabla de precios. El motor calcula centavos enteros y muestra el paquete como alternativa sin agregar ni cobrar exámenes adicionales automáticamente.
- Las ofertas de sede y domicilio usan capacidad oficial. El canje bloquea la regla de cupos y es idempotente; reprogramar conserva la cita previa hasta confirmar un nuevo cupo. Cancelar requiere confirmación explícita. Un cambio de modalidad o dirección exige versión vigente, zona válida, cotización y total aceptado.
- Resultados V2 requieren identidad, celular, correo, formulario físico y consentimiento registrados por SAINSA, PDF marcado como protegido, aviso enviado y respuesta posterior del paciente. Se encolan todos los PDF del aviso. La función permanece deshabilitada por defecto y no envía PDF al modelo.
- La descarga del PDF para WF-11 usa ahora `/api/integration/v2/files/:id` y exige el token vigente del evento reclamado además de la autorización V2. La ruta de archivos V1 queda limitada a avisos y eventos V1.
- La publicación de contenido permite categoría, vigencia, aprobación clínica y retiro. Una preparación no aprobada no puede publicarse. WF-13 prepara una versión nueva completa antes de activarla; WF-03 combina coincidencia textual y similitud semántica cuando hay vectores. La versión anterior sobrevive a un fallo de indexación.
- WF-11 reclama lotes V2, verifica autorización antes de enviar, distingue aceptación de WhatsApp de estados de entrega y evita reintentos automáticos de envíos inciertos. Los eventos V1 mantienen `consumer_version=1`.
- El panel puede dirigir avisos de resultados a V2 solo mediante `VITE_SAINSA_V2_RESULTS_ENABLED=true`. La administración de documentos del panel incluye aprobación, vigencia y retiro.
- Recepción puede preparar y confirmar en el panel visitas domiciliarias de 2 a 10 pacientes. Cada paciente conserva su cotización y exámenes; una sola tarifa de desplazamiento se reparte en centavos según el orden estable de identificadores de contacto. La visita consume un cupo logístico. Un cambio del grupo requiere cancelar la visita completa y crear nuevas cotizaciones; no se cambia un miembro por separado.
- La agenda permite asignar un Auxiliar disponible y preparar cambios de exámenes de una cita individual con nuevo total confirmado. La vista logística de un Auxiliar asignado muestra franja, dirección, zona y número de pacientes, sin exámenes ni datos de contacto. Las acciones manuales sobre citas V2 conservan el consumidor V2.

## Pruebas ejecutadas con datos ficticios

| Comprobación | Resultado |
| --- | --- |
| Migraciones 001, 003, 004, 005, 006 y 007 en PostgreSQL 18 desechable | Correcto; la base se eliminó al terminar. |
| `tests/v2-foundation.ts` | Correcto: contratos de etapa 1, catálogo, cotizaciones y conocimiento. |
| `npm run test:v2:local` | Correcto: etapa 1 y etapa 2 sobre bases desechables. Incluye saludo, examen ambiguo e inexistente, emergencia, clasificación maliciosa rechazada, deduplicación, reprogramación, cancelación rechazada y confirmada, oferta vencida, cotizaciones, ambos cambios de modalidad, cambio de dirección, capacidad domiciliaria, visita compartida con reparto exacto e idempotencia, asignación logística, privacidad de la vista, modificación de exámenes desde integración y panel, resultados, recordatorios, conocimiento, fallos simulados de Meta y Calendar, y pausa humana. |
| `npm run n8n:v2:build` | Correcto: 14 JSON inactivos, referencias de nodos, expresiones, credenciales por nombre y pruebas de algunos nodos Code. |
| `npm run typecheck`, `npm run build`, `npm run n8n:build` | Correcto; V1 no presenta regresiones en su suite existente. |

## Bloqueos reales para el cierre integral

1. Los 14 JSON se importaron inactivos en un n8n aislado con PostgreSQL, Redis y API propios en el VPS. Se enlazaron los ID de subflujos y cuatro credenciales autorizadas. Pasaron pruebas conectadas de OpenAI, creación y eliminación de un evento ficticio en cada calendario de prueba, y saludo sintético por WF-02 más despacho por WF-11 hacia Meta. **Aún falta ejecutar los recorridos de los 14 flujos como conjunto** y comprobar emparejamiento de lotes y documentos.
2. No se ejecutó una prueba extremo a extremo de mensaje entrante real desde Meta hasta respuesta y cita sincronizada en ambos calendarios. El n8n aislado solo escucha en loopback y ninguno de sus flujos está activo. No se han conciliado mensajes con resultado incierto ni eventos Calendar de citas reales; esos eventos no deben activarse para pacientes hasta validarlos.
3. La matriz de 42 escenarios de la especificación no está totalmente aprobada. Las visitas compartidas, asignación logística y cambio de exámenes se probaron localmente; falta validar los flujos conversacionales y fallos externos conectados, entre otros escenarios parciales. Ver `v2-acceptance-matrix.md`.
4. SAINSA aún debe aprobar tarifas individuales, zonas y desplazamiento, plantillas de WhatsApp, protocolos de preparación y plazos de retención. Las tarifas de prueba no se anuncian como reales. La entrega V2 de resultados y los recordatorios siguen apagados.

**Estado de cierre:** desarrollo local avanzado, **etapa 2 no cerrada integralmente**. El siguiente corte requiere resolver los cuatro puntos anteriores y repetir la validación. Ningún workflow V2 debe activarse con el consumidor V1 del mismo número.

**Validación externa realizada en el VPS:** `/opt/sainsa-v2-validation` ejecuta un proyecto Docker independiente, con API y n8n limitados a `127.0.0.1`. Las cuatro credenciales se copiaron al n8n de prueba tras la autorización del usuario; no se copió `WhatsApp account 2` para salida. El 11 de diciembre de 2026 OpenAI devolvió una respuesta; cada calendario aceptó crear y eliminar un evento ficticio. Un saludo sintético pasó por la API y WF-02, quedó `processed` y creó exactamente una respuesta con el saludo aprobado. WF-11 envió esa respuesta al número de pruebas y Meta devolvió `wamid`; el evento quedó `done`. Se restauraron los 14 flujos inactivos y se comprobó la cola vacía. La primera restauración de un probe falló por permisos, se recuperó manualmente y se corrigió. La entrega en el teléfono, la entrada real por Meta y las citas conectadas siguen sin validación integral.
