# Estado de implementación

## Verificado localmente durante la implementación inicial

- La carpeta de trabajo estaba vacía al iniciar.
- Node.js 22, npm 10, Git, Docker CLI, PostgreSQL CLI y SSH están instalados localmente.
- La sesión de n8n está abierta y muestra credenciales llamadas `OpenAi account`, `Google Calendar account` y `Redis account`.
- En la planificación se comprobó que la credencial de prueba `WhatsApp OAuth account 2` tiene el client ID indicado por SAINSA y mostró una prueba de conexión correcta.
- Esquema principal aplicado a la base local exclusiva `sainsa_pilot_test`; datos ficticios iniciales insertados.
- API y panel compilan. Pruebas locales pasan para disponibilidad, agendas separadas, último cupo, roles de PDF, alcance de descarga, pausa humana, historial de entrega, todos los PDF del aviso y recordatorios sin duplicados.
- El panel edita catálogo, horarios por día y documentos; la API ofrece publicación, indexación y búsqueda RAG mediante `pgvector` cuando esté instalado en el VPS.
- El panel muestra incidencias de integración. Para reintentar WhatsApp exige registrar que se comprobó que Meta no entregó el mensaje.
- Tres flujos n8n generados en `workflows/` e importados al servidor como borradores sin publicar; el editor muestra 28, 33 y 8 nodos. Pasan validación estructural y de expresiones, más casos de comportamiento locales.

## Verificado en el VPS durante el despliegue inicial del 7 de diciembre de 2026

- API desplegada en `https://api.srv1298580.hstgr.cloud`; salud HTTPS `200` con PostgreSQL y Redis.
- Pila aislada `sainsa-pilot`: PostgreSQL 17 con `pgvector` 0.8.7 y Redis 8, sin puertos públicos; esquema y datos ficticios aplicados.
- n8n reiniciado con URL y secreto compartido de la API. Llamada autenticada desde n8n a recordatorios devolvió `200`, con `enabled:false`.
- Los flujos de cola vacía y recordatorios deshabilitados se ejecutaron manualmente en n8n y finalizaron correctamente. No hubo envíos ni eventos de Calendar.
- Los tres flujos SAINSA y `Dental Appointments` permanecen sin publicar.
- `OpenAi account` pasó la prueba de conexión; `Google Calendar account` figura conectada; `WhatsApp OAuth account 2` pasó y conserva el client ID indicado. La credencial de envío `WhatsApp account 2` falla con `Invalid access token`. Otra credencial, `WhatsApp account`, pasa, pero su correspondencia con el número de pruebas no está confirmada.
- La clave SSH temporal del despliegue se revocó del VPS y Hostinger, y se eliminaron las copias privadas locales.
- `netlify.toml` deja preparado el build y la URL HTTPS de la API para publicar el panel.
- El código se publicó en `main` de `KevinReyR/LauraAI` (commit `008c7e0`). El panel se publicó manualmente en `https://sensational-cat-5f1164.netlify.app/`; se verificó la pantalla de ingreso, pero la versión publicada aún tiene el origen API relativo y requiere un nuevo despliegue con el build actualizado.
- SAINSA indicó `reinovalabs@gmail.com` para la primera cuenta administrativa y eligió `WhatsApp account` para envíos. La cuenta aún no se ha creado en el VPS. La prueba repetida de `WhatsApp account 2` aún falla con `Invalid access token`; no se usará.

Detalles de despliegue en `docs/vps-deployment.md`.

## Estado observado en el piloto el 7 de diciembre de 2026

- El panel publicado permitió iniciar sesión, ver una conversación de prueba, tomarla para atención humana y enviar una respuesta desde la interfaz. La respuesta se creó como `queued` y terminó en `failed`; esto verifica la ruta panel → API → cola, no la entrega al destinatario.
- La conversación mostró mensajes entrantes y respuestas previas del asistente con estado `sent`. La captura de pantalla no demuestra por sí sola la recepción final en el teléfono.
- La cola de n8n está publicada y consumió el evento `whatsapp.text` de esa respuesta. En la ejecución 4639, `Send Staff Text` usó `WhatsApp account 2` y devolvió `Authorization failed - please check your credentials`. El flujo registró el fallo en la API y el panel mostró `failed`.
- La ejecución general de n8n figuró como `Succeeded` porque el nodo de WhatsApp continúa tras el error y la rama de resultado lo registra. Para comprobar entrega hay que revisar el resultado del nodo y el estado del evento, no solo el estado general de la ejecución.
- El JSON vigente del repositorio selecciona `WhatsApp account` para `Send Staff Text` (commit `6cdb1ed`), mientras la ejecución observada en n8n usó `WhatsApp account 2`. La configuración publicada en el servidor no coincide con el JSON del repositorio. No se cambió la credencial en n8n ni se reintentó el mensaje fallido durante este diagnóstico.

Las afirmaciones del apartado de despliegue inicial sobre flujos sin publicar, panel limitado a ingreso y ausencia de consumidor describen la verificación anterior a esta prueba; quedaron superadas por las observaciones anteriores.

## Pendiente de verificar en el servidor

- Apertura, carga y envío de PDF ficticio protegido desde el panel y por WhatsApp.
- Verificar en n8n la credencial efectiva de cada nodo de salida y corregir `Send Staff Text` con una credencial válida para el número exclusivo de prueba. Confirmar también `SAINSA_WA_PHONE_ID` y los permisos del token en Meta. Después, enviar un mensaje nuevo de prueba y confirmar su recepción en el teléfono y su estado `sent` en el panel. Revisar el mensaje fallido antes de cualquier reintento para evitar duplicados.
- Confirmar en la configuración desplegada el estado del disparador de WhatsApp, el origen API del panel, `WEB_ORIGIN` y la cuenta inicial; la operación observada del panel no prueba los valores exactos de esa configuración.
- Vinculación de credenciales y variables restantes, y prueba de los ramales de WhatsApp, Calendar y RAG descritos en `docs/n8n-flows.md`. Los recordatorios permanecen bloqueados por `SAINSA_REMINDERS_ENABLED=false` hasta aprobación de textos, según la última verificación de configuración.
- Aprobación por Meta de la plantilla neutral para el aviso de resultados y aprobación por SAINSA de los textos de preparación.

La importación de los borradores se verificó en la interfaz de n8n el 6 de diciembre de 2026. No se modificó el flujo `Dental Appointments`.

## Límites locales

La instalación local de PostgreSQL no tiene `pgvector`, así que la búsqueda vectorial aún no se ejecutó. Redis local no está disponible; la prueba usa inyección de Fastify sin iniciar el servidor completo. Los PDF de prueba son ficticios y la carga todavía depende de que el personal confirme que SAINSA los protegió con contraseña; no hay verificación criptográfica del cifrado.

