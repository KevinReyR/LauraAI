# Despliegue del piloto en el VPS

El 7 de diciembre de 2026 se desplegó la API en `https://api.srv1298580.hstgr.cloud` sobre el VPS `72.61.6.7`. Los archivos de despliegue están en `deploy/`. La pila `sainsa-pilot` contiene una API, PostgreSQL 17 con `pgvector` y Redis 8. La base y Redis del piloto están en una red Docker interna, sin puertos publicados. No se modificaron las bases o contenedores preexistentes.

La API y n8n se comunican por HTTPS. Traefik, que ya servía n8n, enruta el subdominio de la API. En `/opt/sainsa-pilot/deploy/.env` están la contraseña aleatoria de la base, el secreto de integración y el origen web temporal. Los secretos permanecen solo en el VPS, con permisos `0600`. El origen web debe cambiarse a `https://sensational-cat-5f1164.netlify.app` para permitir que el panel publicado llame a la API.

Se agregó `/docker/n8n/sainsa.env` al servicio n8n. Contiene la URL de la API, el mismo secreto de integración y el modelo OpenAI predeterminado. El archivo original `/docker/n8n/docker-compose.yml` se respaldó como `/docker/n8n/docker-compose.yml.before-sainsa` antes de agregar `env_file`. n8n se reinició y conservó los tres flujos SAINSA como borradores y `Dental Appointments` sin publicar.

Verificaciones efectuadas:

- `GET /api/health` por HTTPS devolvió `200 {"ok":true}`.
- Desde el contenedor n8n, `POST /api/integration/reminders/enqueue` con el secreto compartido devolvió `200 {"enabled":false,"queued":0}`.
- La extensión `vector` informó versión `0.8.7`. Se cargaron tres servicios y un documento de conocimiento ficticios.
- Dos ejecuciones manuales de n8n terminaron correctamente: cola vacía de integraciones y recordatorios deshabilitados. No se enviaron mensajes ni se crearon eventos.
- El volumen de resultados PDF es escribible por el usuario de la API.

Los tres flujos siguen sin publicar. En n8n, `OpenAi account` pasó la prueba de conexión, `Google Calendar account` aparece conectada y `WhatsApp OAuth account 2` pasó la prueba con el client ID indicado por SAINSA. La credencial de envío `WhatsApp account 2` falla con `Invalid access token`; SAINSA indicó expresamente usar `WhatsApp account`, que pasó la prueba de conexión. La selección aún debe aplicarse a los borradores importados en n8n. No se han habilitado envíos.

Para las pruebas completas faltan el ID del número de prueba de Meta, dos calendarios de prueba y sus IDs, y las plantillas aprobadas para resultados y recordatorios. La cuenta inicial de Administración `reinovalabs@gmail.com` aún debe crearse en el VPS.

El despliegue se actualiza en el VPS con `docker compose -f /opt/sainsa-pilot/deploy/compose.yaml up -d --build`. No usar `down --volumes`: los volúmenes contienen datos del piloto.

La clave SSH temporal usada para este despliegue se retiró del acceso `root`, de Hostinger y del equipo local tras las verificaciones. Para una nueva intervención se necesitará un acceso autorizado nuevamente.

## Panel en Netlify

`netlify.toml` compila `@sainsa/web`, publica `apps/web/dist`, configura `VITE_API_BASE` hacia la API HTTPS del piloto y permite recargar rutas del panel. El panel se publicó manualmente en `https://sensational-cat-5f1164.netlify.app/`; se verificó la pantalla de ingreso. La versión publicada aún usa el origen API relativo y necesita un nuevo despliegue del build actualizado. Cambiar `WEB_ORIGIN` en `/opt/sainsa-pilot/deploy/.env` a la URL exacta del sitio y recrear únicamente la API. La cuenta inicial de Administración ya tiene correo confirmado por SAINSA, pero aún no se ha creado.
