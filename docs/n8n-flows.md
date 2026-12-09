# Flujos nuevos de n8n para el piloto SAINSA

Estado: tres flujos JSON generados en `workflows/`, validados localmente e importados en n8n el 6 de diciembre de 2026. La prueba inicial del 7 de diciembre cubrió la cola vacía y los recordatorios deshabilitados. Más tarde ese día, la cola se publicó y procesó una respuesta del asesor; el envío de WhatsApp falló por autenticación. El estado de publicación de recordatorios no se volvió a comprobar. Usar únicamente el número y los datos de prueba. No modificar `Dental Appointments`.

- [Entrada de WhatsApp y asistente](https://n8n.srv1298580.hstgr.cloud/workflow/A8vSXcgN04NIT-jKRGRW5): 28 nodos visibles en el editor.
- [Cola WhatsApp, Calendar y RAG](https://n8n.srv1298580.hstgr.cloud/workflow/iqUdkU0mqYelUAZVzID7h): 33 nodos visibles en el editor.
- [Recordatorios aprobados](https://n8n.srv1298580.hstgr.cloud/workflow/vpclf901ivpkCRa_8rC60): 8 nodos visibles en el editor.
- Los tres aparecen en el servidor. La conversación de prueba muestra mensajes entrantes y respuestas del asistente; la cola registró el fallo de una respuesta humana. Google Calendar ya pasó pruebas de creación y cancelación en las dos agendas y de reprogramación en sede; las demás ramas de salida siguen pendientes de prueba completa.

### Incidencia de salida humana del 7 de diciembre de 2026

En la ejecución 4639 de la cola, el nodo `Send Staff Text` intentó enviar el texto de prueba y devolvió `Authorization failed - please check your credentials`. El nodo tenía seleccionada `WhatsApp account 2`; el JSON actual del repositorio selecciona `WhatsApp account`. El nodo usa `SAINSA_WA_PHONE_ID` como ID del remitente. La API cambió el evento `whatsapp.text` y el mensaje del panel a `failed`. La ejecución general figuró como correcta porque el error del nodo se transforma en un resultado de entrega fallido y se informa a la API.

Revisar en n8n la credencial guardada en el flujo publicado y confirmar token, permisos, cuenta de WhatsApp e ID del número de prueba en Meta. Guardar y publicar la configuración corregida; enviar un mensaje nuevo de prueba y comprobar recepción y estado `sent`. Antes de reintentar el mensaje fallido, confirmar que Meta no lo entregó. Ninguna credencial ni mensaje se modificó durante el diagnóstico.

## Archivos importables

- `workflows/sainsa-whatsapp-inbound.json`: disparador de WhatsApp, registro idempotente, pausa humana, códigos de reserva, catálogo, RAG, clasificación con OpenAI, cupos, cancelación y respuesta.
- `workflows/sainsa-outbox-worker.json`: cola cada minuto, Google Calendar, plantilla de aviso, PDF protegido, respuesta del asesor e indexación RAG.
- `workflows/sainsa-reminders.json`: barrido horario, deduplicación y envío de recordatorios mediante plantilla aprobada.

Ejecute `npm run n8n:build` desde la raíz para regenerar los archivos y verificar sintaxis, conexiones y casos de comportamiento. La validación local **no sustituye** una ejecución real en la versión de n8n del VPS.

Para completar la configuración, defina en el entorno de n8n (no en los JSON):

| Variable | Valor requerido |
| --- | --- |
| `SAINSA_API_BASE` | URL HTTPS de la API sin `/api` final |
| `SAINSA_WORKFLOW_SECRET` | El mismo `WORKFLOW_SECRET` de la API |
| `SAINSA_WA_PHONE_ID` | ID del número de prueba de Meta |
| `SAINSA_RESULT_TEMPLATE` | Nombre e idioma de la plantilla aprobada, formato `nombre|es_CO` |
| `SAINSA_OPENAI_MODEL` | Opcional; por defecto `gpt-4o-mini` |
| `SAINSA_REMINDER_TEMPLATE` | Plantilla de recordatorio y preparación aprobada por SAINSA y Meta, formato `nombre|es_CO` |

En la **API**, `SAINSA_REMINDERS_ENABLED` permanece en `false` hasta la aprobación del contenido. El endpoint encola citas confirmadas para las próximas 23 a 25 horas, con consentimiento registrado, una sola vez por cita y horario.

Los cuatro nodos de Google Calendar de la cola publicada el 9 de diciembre de 2026 usan estos calendarios de prueba directamente según `appointment.kind`: sede `73b6dd92334b25014358b8646d234f46865d5e1593ff7a3ef693650bd100c820@group.calendar.google.com` y domicilios `8838229b1b3bef1ca1eee5ef3824839226e60df6fe07b19e2061be54fab7416c@group.calendar.google.com`. La credencial `Google Calendar account` mostró ambos nombres en el selector de n8n; sus IDs y zona horaria de Colombia se confirmaron en Google Calendar. Se crearon dos reservas de prueba para el 10 de diciembre a las 08:00; cada evento apareció en su calendario correcto. Después se cancelaron desde el panel: ambas quedaron `synced` y Google Calendar mostró el día sin eventos. La primera creación reveló que el filtro de 404 no reconocía el texto `could not be found`; se corrigieron y publicaron las dos ramas de búsqueda. Una tercera cita de sede se creó a las 08:00, se reprogramó a las 08:30 y Google Calendar mostró el nuevo horario; luego se canceló, quedó `synced` y desapareció del calendario. Las tres citas de prueba quedaron canceladas.

Los JSON usan `WhatsApp OAuth account 2` en el disparador y `WhatsApp account` para todos los envíos, según la elección expresa de SAINSA. La ejecución 4639 demuestra que el flujo publicado aún tenía `WhatsApp account 2` en `Send Staff Text`; no asumir que los JSON reflejan las credenciales efectivas del servidor. Los nodos de OpenAI y Calendar usan `OpenAi account` y `Google Calendar account`. Algunas otras credenciales conservan `SELECT_IN_N8N` y requieren vinculación en el editor. Compruebe también que la instancia permite leer las variables de entorno desde expresiones `$env`.

## Credenciales y canales

- Entrada: nodo **WhatsApp Trigger**, evento **Messages**, credencial `WhatsApp OAuth account 2` de la aplicación Meta indicada por SAINSA.
- Salida: nodo **WhatsApp Business Cloud**. n8n exige una credencial **API key** con token de acceso y Business Account ID para este nodo; la credencial OAuth del disparador no sustituye la de envío. Comprobar si ya existe antes de crearla. [Credenciales oficiales de n8n](https://docs.n8n.io/integrations/builtin/credentials/whatsapp.md).
- OpenAI: usar `OpenAi account` para embeddings y respuestas del asistente. Nunca enviar nombres, teléfonos, documentos ni resultados al modelo durante el piloto.
- Google Calendar: verificar `Google Calendar account`, conceder acceso a dos calendarios de prueba, uno para sede y otro para domicilio. El panel/API son la fuente de cupos.
- API: guardar `WORKFLOW_SECRET` como secreto de n8n. En cada HTTP Request a la API enviar `X-Workflow-Secret`. No ponerlo en el JSON exportado del flujo.
- El disparador de WhatsApp registra un solo webhook por aplicación Meta; probar en un flujo nuevo y dejar `Dental Appointments` sin publicar. [Disparador de n8n](https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.whatsapptrigger/).

## Flujo 1: entrada de WhatsApp

1. **WhatsApp Trigger → Messages.** Aceptar únicamente mensajes recibidos, excluir estados de entrega y mensajes de la propia cuenta. Extraer el ID de mensaje de Meta, celular en E.164, nombre y texto. Guardar el ID original; no generar uno nuevo en reintentos.
2. **HTTP Request:** `POST /api/integration/inbound`, JSON `{ "externalId": "...", "phone": "+57...", "name": "...", "body": "..." }`. La API registra contacto, conversación y mensaje de forma idempotente. Si responde `duplicate: true`, terminar.
3. Si `mode: human`, terminar. Si `resultNoticeId` tiene valor, la API ya encoló **todos** los PDF de ese aviso; terminar sin generar otra respuesta.
4. Para precios, sedes y horarios, consultar el catálogo exacto. Para cupos, `POST /api/integration/offers` genera hasta cinco códigos de seis dígitos que vencen en 30 minutos. El paciente responde con el código; para domicilio nuevo añade su dirección. `POST /api/integration/offers/redeem` reserva o reprograma atómicamente. El personal puede modificar la agenda desde el panel. La cancelación se hace con `POST /api/integration/appointments/{id}/cancel` y el celular del contacto.
5. Para preguntas frecuentes, crear embedding de la consulta con un modelo de **1536 dimensiones** y llamar `POST /api/integration/knowledge/search` con `{ "embedding": [...], "limit": 5 }`. Entregar al modelo únicamente fragmentos publicados recuperados. Si no hay evidencia suficiente, transferir a Recepción con `POST /api/integration/conversations/{id}/handoff`.
6. Responder por WhatsApp solo dentro de la ventana permitida y registrar el ID enviado con `POST /api/integration/outbound`. No dar diagnósticos ni interpretar resultados.

## Flujo 2: cola de integraciones

1. **Schedule Trigger** cada minuto → `POST /api/integration/outbox/claim`. Si `item` es `null`, terminar. Procesar un evento por ejecución para que el orden sea visible.
2. Según `item.kind`:
   - `calendar.upsert`: consultar `GET /api/integration/appointments/{appointmentId}`. Crear o actualizar el evento del calendario de sede o domicilio con el ID determinista `calendarEventId`; nunca crear duplicados al reintentar. Si la cita ya está cancelada, dejar que `calendar.delete` sea el evento vigente.
   - `calendar.delete`: eliminar el ID indicado del calendario que corresponda; tratar ausencia del evento como éxito.
   - `whatsapp.result.notice`: enviar **plantilla de utilidad aprobada por Meta** con texto neutro de disponibilidad y solicitud de respuesta. No incluir información clínica ni PDF. La salida libre fuera de la ventana de atención requiere plantilla aprobada. [Regla de mensajes de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages).
   - `whatsapp.document`: descargar `GET /api/integration/files/{fileId}?eventId={item.id}` como binario, cargar el PDF a Meta y enviarlo como documento al número `to`. La descarga solo funciona para ese evento reclamado, con consentimiento e identidad vigentes, aviso solicitado y conversación en modo bot. Enviar cada PDF de la cola una vez.
   - `whatsapp.text`: enviar el texto del asesor dentro de la ventana permitida.
   - `knowledge.reindex`: consultar `GET /api/integration/knowledge/{documentId}`, dividir el cuerpo publicado en fragmentos de hasta 3000 caracteres, generar embeddings de 1536 dimensiones y enviar `POST /api/integration/knowledge/{documentId}/chunks` con `{ "version": número, "chunks": [{ "content": "...", "embedding": [...] }] }`. La API sustituye los fragmentos de ese documento en una transacción.
3. Llamar siempre `POST /api/integration/outbox/{item.id}/complete` con `{ "success": true, "externalId": "..." }` o `{ "success": false, "error": "..." }`. Si Meta no confirma si envió un mensaje, marcar fallo y **no reenviar automáticamente**; personal revisa la vista **Integraciones** del panel. El reintento de WhatsApp exige comprobar que Meta no entregó el mensaje y enviar `confirmedNoSend: true`.

## Flujo 3: recordatorios

Cada hora llama `POST /api/integration/reminders/enqueue`, que responde sin encolar mientras `SAINSA_REMINDERS_ENABLED` no sea `true`. Si está habilitado, reclama exclusivamente eventos `whatsapp.appointment.reminder`, envía la plantilla aprobada por WhatsApp y registra el resultado en la cola. La cola general excluye estos eventos. La plantilla debe contener el recordatorio y las indicaciones de preparación aprobadas por SAINSA; el flujo no compone instrucciones clínicas.

## Secuencia de prueba y verificación

1. Confirmar conexión vigente de WhatsApp OAuth de entrada, API key de salida, OpenAI y Calendar. Comprobar PostgreSQL, Redis y extensión `pgvector` en el VPS; aplicar `db/001_core.sql` y después `db/002_pgvector.sql`.
2. Crear los dos calendarios de prueba y seleccionar sus IDs en el flujo nuevo. Configurar dominio HTTPS de API y origen HTTPS del panel.
3. Comparar los nodos guardados y publicados en n8n con los JSON del repositorio. Vincular cada credencial y probar cada rama con celular, cita, contenido y PDF ficticios. Comprobar entrada duplicada, cupo agotado, transferencia humana, recordatorio único, solicitud de todos los PDF y fallo ambiguo de envío.
4. Revisar plantilla de aviso y textos de preparación con SAINSA antes de habilitar esas ramas. Mantener el número exclusivo de pruebas.

## Datos pendientes para la prueba completa

La URL HTTPS de la API, el modelo de respuesta `gpt-4o-mini` y `pgvector` ya estaban configurados en el VPS durante el despliegue inicial. SAINSA eligió `WhatsApp account` para la salida; esta credencial pasó la prueba de conexión entonces, pero la ejecución posterior usó `WhatsApp account 2` y falló. Faltan por confirmar el ID del número exclusivo de prueba, los IDs de dos calendarios de prueba, la plantilla de aviso de resultados aprobada por Meta y el contenido de recordatorios aprobado por SAINSA. El modelo de embeddings debe generar vectores de 1536 dimensiones.
