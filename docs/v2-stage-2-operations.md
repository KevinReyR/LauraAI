# Instalación y operación de SAINSA V2

Esta guía describe la operación V2. El [corte de producción](v2-production-cutover.md) registra la activación técnica autorizada del 12 de diciembre de 2026 y sus pendientes. La aceptación conversacional continúa con el número de WhatsApp exclusivo de pruebas; usar únicamente datos ficticios hasta la aprobación de contenido institucional.

## Arquitectura y contratos

WhatsApp entra por WF-01, que normaliza eventos individuales y los persiste mediante `/api/integration/v2/inbound`. WF-02 recupera mensajes pendientes con `/messages/claim`, decide la intención y delega FAQ a WF-03, catálogo a WF-04, reservas a WF-05/06 y gestión de citas a WF-07. La llamada final `/messages/:id/respond` confirma estado, auditoría y respuesta en el outbox; cada mensaje toma una sola rama. Los flujos especializados también ofrecen contratos directos para ofertas, canje y cambios. La cita oficial permanece en PostgreSQL. WF-10 solo prepara recordatorios. WF-11 es el único consumidor de eventos `consumer_version=2`; delega Calendar a WF-12 e índice a WF-13. WF-08 y WF-14 gestionan intervención humana e incidentes. El panel usa rutas con sesión de personal.

Los endpoints de integración exigen `X-Workflow-Secret`; las operaciones de panel exigen sesión y rol. Las rutas V1 conservan `consumer_version=1`. Cada `outbox/:id/complete` exige el token de reclamo. Los eventos de WhatsApp requieren el identificador devuelto por Meta, y la entrega posterior se concilia con los estados entrantes. Si Meta aceptó un mensaje pero se perdió el acuse, se requiere conciliación manual antes de reintentar.

### Interfaces principales

| Operación | Contrato mínimo |
| --- | --- |
| `POST /api/integration/v2/inbound` | `{events:[{eventType,externalId,phone,messageType,body}]}`; devuelve IDs y deduplicación por evento. |
| `POST /api/integration/v2/messages/claim` | `{limit:1..100}`; devuelve mensajes con `processing_token`. |
| `POST /api/integration/v2/messages/:id/respond` | `{claimToken,ai?:{intents:[...]},context?:{knowledgeSourceId?,catalogServiceId?}}`; confirma estado y encola exactamente una respuesta por mensaje. |
| `POST /api/integration/v2/knowledge/retrieve` | `{question,embedding?:[1536 números]}`; devuelve fuentes publicadas, versión, confianza y necesidad de traslado. |
| `POST /api/integration/v2/quotes` y `POST /quotes/:id/items` | Cotización por contacto; cambios de ítems con precios exactos tomados de `services`. |
| `POST /api/integration/v2/offers` y `/offers/redeem` | Oferta por conversación, contacto, servicio, modalidad, fecha y cobertura si aplica; canje con código de seis dígitos. |
| `POST /api/integration/v2/appointments/:id/change` | Exige `expectedVersion`, cupo, cotización, total exacto y `confirmed:true`. |
| `POST /api/v2/results/notices` | Recepción o Auxiliares; `{contactId,fileIds}`; solo con la función habilitada y controles de identidad completos. |
| `POST /api/integration/v2/outbox/claim`, `/:id/authorize`, `/:id/complete` | Reclamar lote, revalidar envío y confirmar con token y respuesta externa. |
| `GET /api/integration/v2/files/:id?eventId=…&claimToken=…` | PDF protegido solo durante un evento V2 reclamado, con aviso solicitado, identidad, consentimiento y conversación en modo bot. |
| `POST /api/v2/home-visits/quotes`, `/v2/home-visits`, `/:id/assign`, `/:id/cancel` | Recepción/Administración: cotizaciones compartidas, confirmación, asignación y cancelación completa de la visita. |
| `POST /api/v2/appointments/:id/exams/quote`, `/confirm` | Recepción/Administración: preparar y confirmar lista de exámenes y total de una cita individual. |

Los estados conversacionales se almacenan con `state_version`; las salidas de OpenAI se limitan a intenciones admitidas. La respuesta clínica, el precio, el cupo, la cancelación y el resultado nunca se confirman a partir de texto del modelo sin la operación del backend.

## Configuración de pruebas

1. Preparar PostgreSQL y Redis de **prueba**. Aplicar `db/001_core.sql`, `003_v2_foundation.sql`, `004_v2_commercial.sql`, `005_v2_knowledge.sql`, `006_v2_delivery.sql`, `007_v2_home_operations.sql` y `008_v2_appointment_reminders.sql` en ese orden. `npm run migrate` ejecuta las migraciones aditivas excepto `002_pgvector.sql`, que es opcional y requiere instalar pgvector. V2 usa un índice propio por versiones sin depender de esa extensión.
2. Configurar la API con `DATABASE_URL`, `REDIS_URL`, `WEB_ORIGIN`, `WORKFLOW_SECRET` y `DATA_DIR`. Mantener `SAINSA_V2_RESULTS_ENABLED=false` hasta validar su ruta y plantilla. Para el entorno de prueba, mantener `SAINSA_V2_REMINDERS_ENABLED=false` salvo durante una prueba controlada; en producción está `true` desde el 14/12/2026 para los avisos de cita aprobados. Definir `SAINSA_CALENDAR_ONSITE_ID` y `SAINSA_CALENDAR_HOME_ID` con los dos calendarios de prueba. La plantilla de cita configurada es `sainsa_recordatorio_cita_v2|es_CO`.
3. Ejecutar `npm ci`, `npm run typecheck`, `npm run build`, `npm run test:v2:local` y `npm run n8n:v2:build`. La prueba local requiere una instancia PostgreSQL de desarrollo accesible mediante `SAINSA_TEST_ADMIN_DATABASE_URL`; crea y elimina bases con prefijo `sainsa_v2_test_`. Importar los 14 JSON de `workflows/v2/` en un n8n aislado, todos **inactivos**. Configurar allí `SAINSA_API_BASE`, `SAINSA_WORKFLOW_SECRET`, `SAINSA_WA_PHONE_ID`, `SAINSA_OPENAI_MODEL`, los dos nombres de plantilla y `SAINSA_V2_WF02_ID`, `SAINSA_V2_WF03_ID`, `SAINSA_V2_WF04_ID`, `SAINSA_V2_WF05_ID`, `SAINSA_V2_WF06_ID`, `SAINSA_V2_WF07_ID`, `SAINSA_V2_WF12_ID`, `SAINSA_V2_WF13_ID` con los IDs asignados tras importar.
4. En n8n seleccionar las credenciales existentes: entrada `WhatsApp OAuth account 2`, salida `WhatsApp account`, IA `OpenAi account` y agenda `Google Calendar account`. No usar `WhatsApp account 2`. No modificar `Dental Appointments`.
5. Activar `VITE_SAINSA_V2_RESULTS_ENABLED=true` en la compilación del panel solo después de habilitar y validar la ruta de resultados V2 en la API. La configuración del panel no sustituye los controles del servidor.

## Prueba y corte controlado

Ejecutar los escenarios de `v2-acceptance-matrix.md` con contactos, servicios, PDF protegidos y credenciales de prueba. Confirmar que WF-11 procesa un lote, que `authorize` impide respuestas durante intervención humana y que los dos calendarios quedan separados. Simular respuestas ambiguas de Meta antes de permitir un reintento. Verificar la cola y los incidentes en el panel, y revisar el estado de entrega que devuelve Meta.

El corte inicial ya ocurrió. Si se repite en otro entorno, desactivar primero el gateway/worker V1 del número de prueba y esperar a que termine su cola. Activar los flujos especializados autorizados y, por último, WF-01 y WF-11. En producción están activos 13 flujos V2; WF-09 (resultados) sigue inactivo. Nunca habilitar simultáneamente dos triggers de WhatsApp para el mismo número ni consumidores V1/V2 sobre la misma versión de eventos.

Para los recordatorios de cita, usar únicamente `sainsa_recordatorio_cita_v2|es_CO` una vez que Meta marque la plantilla como `APPROVED`. WF-11 debe enviar los tres parámetros del cuerpo en orden: fecha `DD/MM/YYYY`, hora de Bogotá y modalidad `sede` o `domicilio`. Activar solo las políticas `advance` (24 horas) y `near` (2 horas) con el texto exacto de la plantilla; `preparation` permanece apagada. Confirmar consentimiento físico registrado y `sync_state=synced` antes del encolado y nuevamente antes del envío. Si se desactiva el servicio, apagar primero `SAINSA_V2_REMINDERS_ENABLED`; los eventos pendientes dejarán de autorizarse.

SAINSA confirmó el 14/12/2026 que Meta aprobó `sainsa_recordatorio_cita_v2` en `es_CO` y que el cuerpo coincide exactamente con `APPOINTMENT_REMINDER_TEXT`. La configuración se aplicó a la API y n8n, WF-10 se publicó y las políticas de 24 y 2 horas se activaron. Falta verificar un envío a una cita futura elegible y su estado de entrega; la aprobación de la plantilla por sí sola no demuestra que el número y la credencial puedan enviarla.

## Recuperación y reversión

Si se detecta una falla, detener primero WF-01 y WF-11 V2, conservar la base y los eventos para conciliación, y devolver las conversaciones activas a Recepción. Conciliar manualmente mensajes cuyo estado externo sea incierto antes de reintentar; el sistema no los reenvía automáticamente. Verificar eventos Calendar pendientes contra ambos calendarios de prueba. Para regresar a V1, reactivar su gateway/worker solo después de detener los equivalentes V2. Las migraciones son aditivas: no borrar tablas V2 ni revertirlas mientras existan citas, resultados u outbox pendientes.

Los plazos de retención de conversaciones, contactos y PDF quedan pendientes de aprobación de SAINSA. Hasta entonces no programar borrado automático de esos datos.

## Operación de visitas compartidas

Recepción o Administración selecciona franja, zona, dirección, pacientes y exámenes en Agenda. «Calcular totales por paciente» crea cotizaciones temporales de 30 minutos y reparte una tarifa de desplazamiento por visita. Si el reparto deja centavos sobrantes, se asignan en orden estable de identificadores de contacto. «Confirmar visita y totales» vuelve a validar cotizaciones, zona, tarifa, duración y cupo bajo bloqueo de base de datos. El calendario domiciliario recibe una referencia común de visita sin nombres ni datos clínicos. Una visita no se reprograma ni se modifica por paciente: Recepción cancela toda la visita, indica un motivo, prepara cotizaciones nuevas y confirma otra franja. La asignación de Auxiliares rechaza franjas superpuestas; su vista logística omite nombres, teléfonos y exámenes.

Para cambiar exámenes de una cita individual, Recepción conserva el examen principal, selecciona la nueva lista, revisa duración y total, y confirma antes de vencer la cotización. El backend rechaza versiones antiguas de cita y exámenes domiciliarios no habilitados. Las citas de una visita compartida usan el procedimiento de cancelación y nueva cotización de la visita.
