# Corte V2 en producción

**Fecha del corte inicial:** 12 de diciembre de 2026. **Estado actualizado al 14 de diciembre:** despliegue técnico activo; 13 flujos V2 publicados, recordatorios de cita a 24 y 2 horas habilitados, resultados V2 y preparación inactivos. Las secciones del corte inicial que siguen registran el estado de ese día; la actualización vigente aparece a continuación.

## Actualización del 14 de diciembre de 2026

- Se publicó WF-11 con envío de hasta tres botones de horario por WhatsApp y un paso para consultar dos opciones adicionales. La API valida que la hora seleccionada pertenezca a las ofertas activas del contacto y conversación. En el n8n aislado Meta aceptó un mensaje de tres botones y devolvió un `wamid`; la entrega en el teléfono no se confirmó de manera independiente.
- SAINSA confirmó la aprobación de la plantilla `sainsa_recordatorio_cita_v2|es_CO` y la coincidencia exacta del texto. Se configuró la plantilla en API y n8n, se habilitó `SAINSA_V2_REMINDERS_ENABLED=true`, se publicó WF-10 y se activaron las políticas de 24 y 2 horas. La política de preparación continúa apagada. La API de encolado respondió `enabled=true, queued=0` porque no había una cita futura que reuniera confirmación, sincronización y consentimiento; aún falta comprobar un envío real y su entrega.
- La API y n8n respondieron HTTP 200 después del despliegue. El panel actualizado se publicó en [Netlify](https://sensational-cat-5f1164.netlify.app/) y el HTML público sirvió el paquete `index-CF45-gA-.js` con HTTP 200. La corrección de Agenda muestra todos los exámenes asociados a una cita.
- Los respaldos previos a estos cambios de WF-11 y de los archivos de entorno están en el VPS, bajo `/opt/sainsa-v2-prod/.data/`, restringidos a root. No se copiaron secretos al repositorio.

## Despliegue realizado

- Código de la rama `codex/sainsa-v2` en `/opt/sainsa-v2-prod`. El proyecto Docker `sainsa-pilot` usa el mismo volumen PostgreSQL y Redis; la API V2 responde en `https://api.srv1298580.hstgr.cloud/api/health`.
- Las migraciones 001 y 003–007 se probaron primero sobre una copia de la base V1 y luego se aplicaron a producción. No se borraron tablas ni datos V1.
- El n8n de producción conserva los tres flujos SAINSA V1 inactivos y los 13 flujos ajenos activos. Se importaron 14 flujos V2 con las credenciales `WhatsApp OAuth account 2` (entrada), `WhatsApp account` (salida), `OpenAi account` y `Google Calendar account`. Hay 12 flujos V2 publicados. WF-09 (resultados) y WF-10 (recordatorios) permanecen inactivos.
- La API tiene `SAINSA_V2_RESULTS_ENABLED=false`, `SAINSA_V2_REMINDERS_ENABLED=false` y `SAINSA_REMINDERS_ENABLED=false`. Usa los dos calendarios de prueba suministrados por SAINSA. La plantilla, las tarifas, zonas y preparaciones oficiales aún no están aprobadas; los 21 servicios y la sede actual están marcados como datos de prueba.
- El disparador WF-01 usa un `webhookId` estable. El 12 de diciembre entró un «Hola» real por Meta: PostgreSQL registró el mensaje como `processed`, la respuesta en el outbox como `done` y el mensaje saliente como `delivered`. El usuario confirmó en su teléfono el saludo «Buen día, te saludamos de SAINSA IPS. ¿En qué podemos ayudarte el día de hoy?».
- Se creó en Meta la plantilla de utilidad `sainsa_recordatorio_cita_v2|es_CO` para avisos de citas a 24 y 2 horas; quedó **PENDING** al crearla. El contenido no incluye instrucciones de preparación. WF-10, la variable de envío y las políticas deben permanecer apagadas hasta que Meta la apruebe y pase la prueba conectada.
- La API de producción incluye la validación de políticas, consentimiento y sincronización de Calendar; se aplicó `008_v2_appointment_reminders.sql` y las políticas siguen apagadas. WF-11 se actualizó con los tres parámetros de la plantilla y volvió a publicarse; se comprobaron 12 flujos V2 activos, el gateway y la salud de la API. Antes del cambio se guardó una exportación de WF-11 en el respaldo restringido del VPS.
- La imagen de API de producción instala solo dependencias de ejecución y no incluye `tsx`; por eso `npm run migrate` no se puede ejecutar dentro de ese contenedor. La migración 008 se aplicó con `psql` al contenedor PostgreSQL y se verificaron las tres políticas. Mantener este procedimiento para migraciones futuras o añadir un ejecutor de migración a la imagen.
- El panel V2 se publicó manualmente en [Netlify](https://sensational-cat-5f1164.netlify.app/) como despliegue `6b1d9728771d0b53209186c2`. El HTML público carga el paquete V2, la ruta `/agenda` responde HTTP 200 y el preflight CORS de la API acepta el origen del panel.

## Evidencia y respaldo

### Incidente de consulta de precio — 12 de diciembre de 2026

El mensaje «Quisiera hacerme un hemograma, que precio tiene?» entró a las 4:20 p. m. de Bogotá y quedó en `processing`. La ejecución de WF-02 terminó en `AI Guided Reply Transaction` con `invalid syntax`: el generador había producido un cierre `}}` dentro de una expresión n8n. Tras corregirlo, se recuperó ese mensaje sin respuesta previa ni duplicado. La clasificación lo había enviado a FAQ, donde no encontró una respuesta aprobada y activó la intervención humana. WF-11 tenía además un error de asociación de elementos al reclamar varios eventos: intentó completar el evento de aviso interno en lugar de la respuesta pausada y recibió HTTP 409.

Se corrigieron la expresión, el enrutamiento directo de consultas explícitas de precio, la asociación por índice de los eventos y la autorización del aviso de traslado a Recepción. La API y WF-02/WF-11 se actualizaron; el evento retenido se recuperó con una respuesta sin tarifa no validada. PostgreSQL registra esa salida como `done` y `delivered`. La conversación permanece en modo humano para seguimiento por Recepción. El catálogo exacto V2 contiene **0 exámenes y 0 paquetes**; los 21 servicios heredados están marcados como prueba, por lo que aún falta cargarlos y aprobar tarifas antes de responder un precio automáticamente. Las dos respuestas ficticias creadas en la validación aislada se retiraron sin envío; los 14 flujos aislados quedaron inactivos.

Las pruebas aisladas conectadas cubrieron reserva en sede, domicilio, reprogramación domiciliaria, cancelación y sincronización con ambos calendarios. Las respuestas a números ficticios se retiraron de la cola y los 14 flujos del n8n aislado quedaron inactivos. La migración de una copia de la base V1 pasó antes del corte.

En el VPS, `/opt/sainsa-v2-backups/20261212-precutover` contiene un `pg_dump` de la base V1, archivos previos de la API, configuración de n8n y exportaciones de sus flujos y credenciales cifradas. El directorio y sus archivos se restringieron a `root` (`700`/`600`). No copiar estos respaldos al repositorio.

## Reversión

1. Despublicar primero WF-01 y WF-11 V2 y reiniciar n8n. Conciliar eventos de WhatsApp con resultado incierto antes de reintentar o cambiar de consumidor.
2. Despublicar los demás flujos V2. Confirmar que los tres flujos SAINSA V1 y los 14 V2 no compiten por el número. Conservar activos los flujos ajenos.
3. Si falla la API, reconstruir solo el servicio `api` desde `/opt/sainsa-pilot/deploy/compose.yaml` y su copia previa. Las migraciones V2 son aditivas; no borrar tablas V2 con citas o eventos pendientes.
4. Rehabilitar V1 únicamente tras comprobar su webhook y la cola. Las exportaciones y el respaldo de base permanecen disponibles para recuperar el estado previo.

## Pendientes de aceptación

- El saludo real ya tiene recepción y entrega confirmadas; continuar con las pruebas de citas y demás recorridos conectados.
- Validar con una sesión de personal las vistas V2 del panel y su operación sobre datos reales aprobados.
- Obtener la aprobación de Meta y validar el envío de la nueva plantilla antes de habilitar recordatorios de citas. Preparaciones, resultados, tarifas, zonas y retención siguen pendientes de sus propias aprobaciones.
- Completar las filas parciales de [la matriz de aceptación](v2-acceptance-matrix.md); no declarar cierre integral mientras sigan pendientes.
