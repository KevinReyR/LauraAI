# Flujos nuevos de n8n para el piloto SAINSA

**Estado al 10 de diciembre de 2026:** los tres flujos figuran **Published** en n8n. Los JSON de `origin/main` incorporan la corrección del contexto de citas, el saludo cálido y la eliminación del prefijo `[PILOTO SAINSA]`; todavía falta comprobar una conversación completa sobre la versión publicada. Antes de importar, comparar los JSON con n8n. Usar únicamente el número exclusivo de pruebas. No modificar `Dental Appointments`.

- [Entrada de WhatsApp y asistente](https://n8n.srv1298580.hstgr.cloud/workflow/A8vSXcgN04NIT-jKRGRW5): 28 nodos visibles en el editor.
- [Cola WhatsApp, Calendar y RAG](https://n8n.srv1298580.hstgr.cloud/workflow/iqUdkU0mqYelUAZVzID7h): 33 nodos visibles en el editor.
- [Recordatorios aprobados](https://n8n.srv1298580.hstgr.cloud/workflow/vpclf901ivpkCRa_8rC60): 8 nodos visibles en el editor.
- La entrada recibió mensajes de prueba por WhatsApp. La cola procesó respuestas y siete publicaciones de conocimiento; PostgreSQL contenía 13 fragmentos RAG el 10/12. En Google Calendar se comprobaron creación y cancelación en ambas agendas y reprogramación en sede el 9/12. Publicación y ejecución general correcta no garantizan que cada envío de Meta se haya entregado.

## Archivos importables

- `workflows/sainsa-whatsapp-inbound.json`: disparador de WhatsApp, registro idempotente, pausa humana, códigos de reserva, catálogo, RAG, clasificación con OpenAI, cupos, cancelación y respuesta.
- `workflows/sainsa-outbox-worker.json`: cola cada minuto, Google Calendar, plantilla de aviso, PDF protegido, respuesta del asesor e indexación RAG.
- `workflows/sainsa-reminders.json`: barrido horario, deduplicación y envío de recordatorios mediante plantilla aprobada.

En un checkout actualizado de `origin/main`, ejecute `npm run n8n:build` desde la raíz para regenerar los archivos y verificar sintaxis, conexiones y casos de comportamiento. La validación local **no sustituye** una ejecución real en la versión de n8n del VPS.

Para completar la configuración, defina en el entorno de n8n (no en los JSON):

| Variable | Valor requerido |
| --- | --- |
| `SAINSA_API_BASE` | URL HTTPS de la API sin `/api` final |
| `SAINSA_WORKFLOW_SECRET` | El mismo `WORKFLOW_SECRET` de la API |
| `SAINSA_WA_PHONE_ID` | `1061105757076138`, observado en `metadata.phone_number_id` y agregado al entorno de n8n el 7/12 |
| `SAINSA_RESULT_TEMPLATE` | Nombre e idioma de la plantilla aprobada, formato `nombre|es_CO` |
| `SAINSA_OPENAI_MODEL` | Opcional; por defecto `gpt-4o-mini` |
| `SAINSA_REMINDER_TEMPLATE` | Plantilla de recordatorio y preparación aprobada por SAINSA y Meta, formato `nombre|es_CO` |

En la última verificación documentada de la **API** (7/12), `SAINSA_REMINDERS_ENABLED` era `false`. Confirmar que siga así hasta la aprobación del contenido. Cuando se habilite, el endpoint encola citas confirmadas para las próximas 23 a 25 horas, con consentimiento registrado, una sola vez por cita y horario.

Los calendarios de sede y domicilio están configurados directamente en los nodos de Google Calendar de la cola publicada, no mediante variables `SAINSA_CALENDAR_SEDE` y `SAINSA_CALENDAR_DOMICILIO`. El nodo `Create Calendar Event` se inspeccionó el 10/12: usa `Google Calendar account` y una expresión que selecciona el ID según `appointment.kind`. El [estado actual](implementation-status.md) registra ambos IDs. El JSON de `origin/main` selecciona `WhatsApp account` para salidas; en la ejecución 4639 del 7/12, el nodo `Send Staff Text` publicado todavía usó `WhatsApp account 2` y falló por autenticación. Verificar cada credencial efectiva antes de reintentar. Los nodos de OpenAI usan `OpenAi account`.

## Credenciales y canales

- Entrada: nodo **WhatsApp Trigger**, evento **Messages**, credencial `WhatsApp OAuth account 2` de la aplicación Meta indicada por SAINSA.
- Salida: nodo **WhatsApp Business Cloud** con la credencial elegida `WhatsApp account`. La credencial OAuth del disparador no sustituye la credencial de envío. La ejecución 4639 documentó un fallo cuando `Send Staff Text` todavía tenía `WhatsApp account 2`; revisar lo guardado en cada nodo publicado. [Credenciales oficiales de n8n](https://docs.n8n.io/integrations/builtin/credentials/whatsapp.md).
- OpenAI: usar `OpenAi account` para embeddings y respuestas del asistente. Nunca enviar nombres, teléfonos, documentos ni resultados al modelo durante el piloto.
- Google Calendar: `Google Calendar account` está seleccionada en `Create Calendar Event`; los dos calendarios de prueba se verificaron con eventos. El panel/API son la fuente de cupos.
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

## Verificaciones efectuadas y prueba pendiente

1. El 9/12 se crearon reservas de prueba para sede y domicilio a las 08:00 del 10/12; cada evento apareció en el calendario correcto. Se cancelaron desde el panel y ambas quedaron `synced`. Una tercera cita de sede se movió de 08:00 a 08:30 y luego se canceló; Google Calendar mostró el cambio y después el día sin eventos. Las tres citas de prueba quedaron canceladas. La primera prueba reveló un filtro de 404 que no reconocía `could not be found`; se corrigió y publicó en las ramas de búsqueda.
2. El 10/12 se publicaron siete documentos de conocimiento y se comprobó que `knowledge_chunks` contenía 13 fragmentos. Esta verificación cubre la persistencia e indexación; no demuestra todavía la calidad de una respuesta conversacional RAG completa.
3. Repetir una conversación por WhatsApp después de la corrección de `origin/main`: saludo, precio de un paquete real, reserva, segundo cambio de la misma cita, cancelación y transferencia humana. Confirmar la recepción en el teléfono y el estado de entrega, además de la ejecución de n8n.
4. Probar con PDF ficticio protegido el aviso, la respuesta del paciente y la entrega de todos los archivos del aviso. Confirmar plantillas y preparaciones con SAINSA y Meta antes de habilitar esas ramas. Comprobar el bloqueo operativo de recordatorios; el valor `SAINSA_REMINDERS_ENABLED=false` se verificó por última vez el 7/12.

## Datos pendientes para la prueba completa

La URL HTTPS de la API, `pgvector`, el ID del número de prueba y los dos IDs de Calendar ya se configuraron en el piloto. Quedan por confirmar la credencial efectiva de cada nodo saliente de WhatsApp, la plantilla aprobada de aviso de resultados, el contenido de recordatorios y las preparaciones autorizadas por SAINSA. El modelo de embeddings debe producir vectores de 1536 dimensiones. El flujo publicado puede diferir tanto de los JSON locales como de `origin/main`; comparar antes de volver a desplegar.
