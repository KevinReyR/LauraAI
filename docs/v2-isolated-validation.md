# Entorno aislado de validación V2

## Recordatorios de cita — 12 de diciembre de 2026

Se aplicó `008_v2_appointment_reminders.sql` a la base aislada. Las políticas `advance` (24 horas) y `near` (2 horas) contienen el texto de la plantilla; las tres políticas siguen deshabilitadas y no hay eventos de recordatorio pendientes. La API aislada respondió en `/api/health`; WF-11 aislado se actualizó con fecha, hora y modalidad en el cuerpo de la plantilla, y los 14 flujos permanecen inactivos. Las pruebas locales pasaron con 100 recordatorios deduplicados y autorización revocada al deshabilitar una política. Falta enviar la plantilla por WhatsApp cuando Meta la apruebe.

Este entorno usa el mismo VPS, pero crea un proyecto Docker independiente: PostgreSQL, Redis, API y n8n con volúmenes propios. API y n8n solo escuchan en `127.0.0.1` del VPS (`3001` y `5679`). No tienen rutas Traefik ni publican webhooks. Los flujos V1 publicados y sus datos permanecen en sus contenedores actuales.

## Preparación

Desde una copia de la rama `codex/sainsa-v2` en el VPS, ejecutar `bash scripts/start-v2-validation.sh`. El script genera `.env.v2-validation` con permisos `600`, aplica las migraciones V2 en la base nueva, carga datos ficticios y comprueba `/api/health` y `/healthz`. No imprime claves. El archivo de entorno y los volúmenes no se comparten con producción.

Los 14 JSON de `workflows/v2/` están montados en n8n como `/validation-workflows` y se importaron inactivos. `bash scripts/bind-v2-validation-workflows.sh` exporta los flujos aislados, exige exactamente 14 y todos inactivos, configura sus ID de subflujos y recrea solo el n8n de prueba. El usuario autorizó copiar las cuatro credenciales indicadas abajo; `copy-v2-validation-credentials.sh` y `link-v2-validation-credentials.sh` realizaron esa operación. La entrada de Meta no se debe cambiar al nuevo webhook mientras el nuevo n8n solo escuche en loopback.

## Conexiones verificadas el 11 de diciembre de 2026

- OpenAI: ejecución CLI del probe temporal con `OpenAi account`; respuesta recibida sin error de nodo.
- Calendar sede y domicilios: `Google Calendar account` creó un evento ficticio en cada ID de calendario y el nodo siguiente lo eliminó; ambas ejecuciones terminaron en `Delete Fictitious Event` con `success: true`.
- WhatsApp saliente: `WhatsApp account` envió un texto técnico al número de pruebas previamente usado; Meta devolvió un ID `wamid`. La aceptación de Meta no demuestra entrega al teléfono.
- Saludo y despacho V2: un evento sintético `Hola` pasó por `/api/integration/v2/inbound` y WF-02. PostgreSQL registró el mensaje como `processed` y un solo evento `whatsapp.assistant.reply` con el saludo aprobado, sin prefijo de piloto. Una segunda prueba usó el número de pruebas terminado en 8566; WF-11 reclamó el único evento pendiente, lo autorizó y lo envió con `WhatsApp account`. Meta devolvió `wamid` y el evento quedó `done`. La entrada fue sintética; la entrega en el teléfono y el webhook entrante real siguen pendientes.
- Cada probe sustituyó temporalmente el ID de WF-14 mientras n8n estaba detenido; se restauraron los 14 flujos y se reinició el n8n aislado. Un error inicial de permisos impidió la primera restauración automática; se restauró manualmente, se verificaron 14 flujos inactivos y se corrigió el script para las siguientes ejecuciones.
- La ejecución CLI de un subflujo inactivo falló; `run-v2-isolated-probe.sh` publica WF-02 temporalmente solo en el n8n aislado y restaura el respaldo. WF-11, cuyo disparador es programado, se ejecutó con un disparador manual temporal y luego se restauró el JSON original. Después de las pruebas se verificaron 14 flujos inactivos y ninguna salida V2 pendiente. Dos saludos ficticios de intentos previos se retiraron de la cola sin enviarlos.

Las conexiones y el saludo sintético no validaban por sí solos una reserva. Los flujos permanecen inactivos y no se ha publicado una ruta de entrada para el entorno aislado.

## Avance conectado del 12 de diciembre de 2026

- Un mensaje sintético de reserva para el contacto ficticio `+573110000002` pasó por WF-02 y el subflujo de citas en sede. Se ofrecieron cinco franjas; el canje de un código de seis dígitos confirmó la cita ficticia `a0f1a635-eb9d-463d-8f3c-ef0690e6c3be` para el 14 de diciembre de 2026 a las 8:00 a. m. Ningún mensaje se envió al número ficticio; los dos eventos de WhatsApp generados se retiraron de la cola.
- La primera ejecución de WF-12 creó en Google Calendar el evento `sainsaa0f1a635eb9d463d8f3cef0690e6c3be`, pero el despachador no recibió un resultado porque el flujo terminaba en una rama vacía. Se sustituyeron los filtros paralelos por un Switch de seis salidas. La repetición encontró el evento existente; n8n devolvía un mensaje genérico de error al intentar crearlo otra vez. Una consulta independiente confirmó que el evento ya estaba en el calendario de sede.
- WF-12 ahora, si falla una creación, intenta actualizar el mismo ID y solo reporta éxito cuando Google confirma la actualización. La ruta de traslado de calendario también verifica mediante actualización antes de borrar el evento anterior. Una prueba directa de WF-12 devolvió `success:true` y el ID previsto.
- WF-11 reclamó de nuevo el evento `calendar.upsert` fallido, ejecutó WF-12 y completó el outbox como `done`. PostgreSQL mostró `sync_state=synced` y `calendar_event_id=sainsaa0f1a635eb9d463d8f3cef0690e6c3be`. El evento se consultó en Google y existe. Tras cada probe se restauraron y verificaron los 14 flujos inactivos.
- Los probes técnicos crearon y eliminaron eventos temporales en ambos calendarios. Aún falta una reserva domiciliaria completa con WF-06 y WF-11, además de reprogramación, cancelación, webhook entrante real y confirmación de entrega de WhatsApp.

### Intento de reserva domiciliaria del 12 de diciembre

Se inició `run-v2-isolated-probe.sh` con el contacto ficticio `+573110000001` y la solicitud «Quiero agendar DEMO: Hemograma piloto a domicilio para 2026-12-15». Después del reinicio de Codex, Hostinger Connector confirmó que los cuatro contenedores aislados seguían activos. Sus registros de API muestran que el 12 de diciembre, entre las 17:17:12 y las 17:17:15 UTC, `/api/integration/v2/inbound`, `/api/integration/v2/messages/claim` y `/api/integration/v2/messages/:id/respond` devolvieron HTTP 200. El registro de n8n muestra un reinicio y que volvió a estar listo a las 17:17:24 UTC.

Esta evidencia confirmaba recepción y procesamiento de la entrada sintética, pero no revelaba el texto de la respuesta, ofertas, cita, evento en Calendar, cola de salida ni los estados `active` de los 14 flujos. En ese punto, la prueba domiciliaria conectada seguía **sin verificar**. Hostinger Connector permite consultar el proyecto, contenedores y registros, pero no ofrece una operación para consultar PostgreSQL o ejecutar los scripts de inspección dentro del VPS. No se usó el navegador ni se cambió la instancia de producción para esta revisión.

### Continuación domiciliaria verificada por SSH

Con la autorización posterior para usar SSH solo en el entorno aislado, se comprobó que había 14 flujos V2 inactivos. PostgreSQL mostró que la primera respuesta pidió municipio, barrio y dirección; no había ofertas ni cita y existía una respuesta pendiente al número ficticio. Se retiró esa salida sin enviarla.

El primer seguimiento con «Municipio ficticio, Barrio ficticio, Calle 1 # 2-3» falló con HTTP 400 «Tipo y fecha válidos requeridos». La fecha `DATE` almacenada regresaba de PostgreSQL como objeto `Date`, pero `findAvailability` esperaba `AAAA-MM-DD`. Se normalizó la fecha en `v2-orchestrator.ts` y se añadió una prueba de conversación de dos mensajes. `npm run test:v2:local` y `npm run typecheck` pasaron. La API corregida se reconstruyó únicamente en `sainsa-v2-validation`.

El segundo seguimiento, «Municipio ficticio, Barrio ficticio, Calle 9», produjo cinco ofertas para el 15 de diciembre de 2026. El código ficticio `140534` confirmó la cita domiciliaria `3659396e-a8e7-4eaf-89d0-259f40330ee9` a las 8:00 a. m. de Bogotá. WF-11 despachó `calendar.upsert` mediante WF-12; el evento `sainsa3659396ea8e74eaf89d0259f40330ee9` quedó `done` y la cita `synced` en PostgreSQL. Las salidas de WhatsApp al número ficticio se marcaron como retiradas. La comprobación final mostró 14 flujos V2 inactivos, cero eventos V2 pendientes y los dos eventos Calendar de prueba (sede y domicilio) completados. La entrada siguió siendo sintética; webhook real de Meta y entrega al teléfono siguen pendientes.

El error de n8n incluyó el secreto de workflow aislado en su registro técnico. Se rotó ese secreto en `.env.v2-validation`, se recrearon solo la API y n8n de prueba y se comprobaron sus endpoints de salud. La clave pública SSH temporal se retiró del VPS mediante Hostinger Connector y los archivos de clave locales se eliminaron.

### Reprogramación y cancelación conectadas

El contacto ficticio domiciliario pidió reprogramar la cita para el 16 de diciembre de 2026. WF-02 generó cinco ofertas y conservó la cita original hasta el canje del código `391553`. Tras el canje, la misma cita conservó su identificador y dirección, cambió a las 8:00 a. m. del 16 de diciembre y WF-11/WF-12 actualizaron el mismo evento del calendario domiciliario; `sync_state` quedó `synced`.

La petición de cancelación produjo el texto «Para cancelarla, responde “confirmo cancelar”» y dejó la cita confirmada. La respuesta explícita la canceló y encoló `calendar.delete`. WF-11/WF-12 completaron ese evento como `done`. Las salidas a números ficticios se retiraron antes del despacho; los probes restauraron los 14 flujos aislados inactivos.

## Pruebas por niveles

1. Confirmar salud de API y n8n, migraciones y datos de ejemplo; comprobar que no hay publicaciones ni puertos públicos nuevos.
2. Importar los flujos inactivos, resolver las referencias entre flujos y ejecutar casos manuales con eventos sintéticos y datos ficticios. Comprobar un solo mensaje de salida por evento, deduplicación y que el bot respete la pausa humana.
3. Con autorización específica para copiar credenciales, usar `copy-v2-validation-credentials.sh` con los cuatro ID en el orden entrada `WhatsApp OAuth account 2`, salida `WhatsApp account`, IA `OpenAi account`, agenda `Google Calendar account`. El script valida nombre e ID, transmite cada credencial directamente entre contenedores, importa solo esas cuatro y elimina copias temporales en texto claro. Luego usar `link-v2-validation-credentials.sh` con los mismos ID para actualizar únicamente los 14 flujos aislados y volver a verificar que estén inactivos. Confirmar el ID del número de prueba y el acceso de Google a los dos calendarios antes de las llamadas externas.
4. Solo después de verificar los pasos anteriores, habilitar temporalmente una entrada pública exclusiva de pruebas y coordinar el cambio de webhook de Meta del número de pruebas. Ejecutar los escenarios conectados, conciliar los ID de mensajes y eventos Calendar y restaurar el webhook anterior. No publicar V2 en el n8n actual ni habilitar resultados o recordatorios reales.

La etapa 2 se cierra únicamente con evidencia conectada de WhatsApp, OpenAI y ambos calendarios, además de la matriz de aceptación actualizada. `start-v2-validation.sh` por sí solo no completa esa prueba.
