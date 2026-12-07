# Despliegue del piloto en el VPS

Este documento conserva las verificaciones del despliegue inicial del 7 de diciembre de 2026. La sección final registra la observación posterior del panel y la cola de n8n; los valores efectivos del entorno no se volvieron a inspeccionar.

El 7 de diciembre de 2026 se desplegó la API en `https://api.srv1298580.hstgr.cloud` sobre el VPS `72.61.6.7`. Los archivos de despliegue están en `deploy/`. La pila `sainsa-pilot` contiene una API, PostgreSQL 17 con `pgvector` y Redis 8. La base y Redis del piloto están en una red Docker interna, sin puertos publicados. No se modificaron las bases o contenedores preexistentes.

La API y n8n se comunican por HTTPS. Traefik, que ya servía n8n, enruta el subdominio de la API. Durante el despliegue inicial, `/opt/sainsa-pilot/deploy/.env` contenía la contraseña aleatoria de la base, el secreto de integración y un origen web temporal. Los secretos permanecían solo en el VPS, con permisos `0600`. La configuración efectiva posterior de `WEB_ORIGIN` queda pendiente de inspección.

Se agregó `/docker/n8n/sainsa.env` al servicio n8n. Contiene la URL de la API, el mismo secreto de integración y el modelo OpenAI predeterminado. El archivo original `/docker/n8n/docker-compose.yml` se respaldó como `/docker/n8n/docker-compose.yml.before-sainsa` antes de agregar `env_file`. n8n se reinició y conservó los tres flujos SAINSA como borradores y `Dental Appointments` sin publicar.

Verificaciones efectuadas:

- `GET /api/health` por HTTPS devolvió `200 {"ok":true}`.
- Desde el contenedor n8n, `POST /api/integration/reminders/enqueue` con el secreto compartido devolvió `200 {"enabled":false,"queued":0}`.
- La extensión `vector` informó versión `0.8.7`. Se cargaron tres servicios y un documento de conocimiento ficticios.
- Dos ejecuciones manuales de n8n terminaron correctamente: cola vacía de integraciones y recordatorios deshabilitados. No se enviaron mensajes ni se crearon eventos.
- El volumen de resultados PDF es escribible por el usuario de la API.

En esta verificación inicial, los tres flujos seguían sin publicar. En n8n, `OpenAi account` pasó la prueba de conexión, `Google Calendar account` aparecía conectada y `WhatsApp OAuth account 2` pasó la prueba con el client ID indicado por SAINSA. La credencial de envío `WhatsApp account 2` falló con `Invalid access token`; SAINSA indicó expresamente usar `WhatsApp account`, que pasó la prueba de conexión. Esos resultados iniciales no acreditan la configuración posterior de los flujos publicados.

Para las pruebas completas faltaban el ID del número de prueba de Meta, dos calendarios de prueba y sus IDs, y las plantillas aprobadas para resultados y recordatorios. La cuenta inicial de Administración `reinovalabs@gmail.com` aún no se había creado en esta verificación inicial.

El despliegue se actualiza en el VPS con `docker compose -f /opt/sainsa-pilot/deploy/compose.yaml up -d --build`. No usar `down --volumes`: los volúmenes contienen datos del piloto.

La clave SSH temporal usada para este despliegue se retiró del acceso `root`, de Hostinger y del equipo local tras las verificaciones. Para una nueva intervención se necesitará un acceso autorizado nuevamente.

## Panel en Netlify

`netlify.toml` compila `@sainsa/web`, publica `apps/web/dist`, configura `VITE_API_BASE` hacia la API HTTPS del piloto y permite recargar rutas del panel. En la verificación inicial, el panel se había publicado manualmente en `https://sensational-cat-5f1164.netlify.app/`, pero solo se comprobó la pantalla de ingreso y el build aún usaba un origen API relativo.

## Observación posterior del 7 de diciembre de 2026

El panel publicado permitió iniciar sesión, ver conversaciones, tomar una para atención humana y encolar una respuesta. Esto supera la verificación limitada a la pantalla de ingreso, aunque no confirma los valores efectivos de `VITE_API_BASE` ni `WEB_ORIGIN` ni el método con que se creó la cuenta.

La cola de n8n ya estaba publicada y reclamó un evento `whatsapp.text`. La ejecución 4639 llegó a `Send Staff Text`, que usó `WhatsApp account 2` y devolvió `Authorization failed - please check your credentials`. El evento y el mensaje terminaron en `failed`; no se confirmó la entrega por WhatsApp. El JSON actual del repositorio selecciona `WhatsApp account`, por lo que hay que revisar la credencial guardada en el flujo publicado antes de repetir la prueba. La configuración de n8n, el mensaje fallido y los secretos no se modificaron durante esta observación.
