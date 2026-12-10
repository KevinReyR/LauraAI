# Despliegue del piloto en el VPS

**Corte: 10 de diciembre de 2026.** La API se sirve en `https://api.srv1298580.hstgr.cloud` desde el VPS `72.61.6.7`; el portal está en [Netlify](https://sensational-cat-5f1164.netlify.app/) y los tres flujos SAINSA figuran publicados en [n8n](https://n8n.srv1298580.hstgr.cloud/). Consulte el [estado del proyecto](implementation-status.md) para los límites de las pruebas de extremo a extremo.

## Pila y configuración

- `/opt/sainsa-pilot/deploy/compose.yaml` define la API, PostgreSQL 17 con `pgvector` y Redis 8. La base, Redis y el volumen de PDF no exponen puertos públicos. La API se publica detrás de Traefik, que también sirve n8n. Los contenedores preexistentes del VPS no se modificaron durante el despliegue inicial.
- `/opt/sainsa-pilot/deploy/.env` conserva secretos de la API y `SAINSA_WEB_ORIGIN`; `/docker/n8n/sainsa.env` aporta a n8n la URL de la API, el secreto compartido y parámetros del piloto. No copiar valores secretos a Git. El `docker-compose.yml` original de n8n se respaldó como `/docker/n8n/docker-compose.yml.before-sainsa` antes de agregar `env_file`.
- `netlify.toml` compila `@sainsa/web`, publica `apps/web/dist` y fija `VITE_API_BASE` hacia la API HTTPS. El origen del portal se configuró en el VPS y el preflight CORS devolvió HTTP 204 con el origen permitido. La cuenta inicial `reinovalabs@gmail.com` existe; su contraseña no está en este repositorio.
- Para actualizar la pila de SAINSA: `docker compose -f /opt/sainsa-pilot/deploy/compose.yaml up -d --build`. No ejecutar `down --volumes`: los volúmenes contienen datos del piloto. La clave SSH temporal utilizada en el despliegue inicial se retiró después de las verificaciones.

## Verificaciones registradas

| Fecha | Comprobación | Resultado |
| --- | --- | --- |
| 7/12 | `GET /api/health` por HTTPS | `200 {"ok":true}` con PostgreSQL y Redis. |
| 7/12 | Llamada autenticada desde n8n a `/api/integration/reminders/enqueue` | `200 {"enabled":false,"queued":0}`. Es la última comprobación documentada de ese indicador; no inferir su valor actual sin revisarlo. |
| 7/12 | `pgvector`, volumen de resultados y panel | Extensión `vector` 0.8.7; volumen escribible por la API; inicio de sesión administrativo contra la API con HTTP 200. |
| 7/12 | `Send Assistant Reply` | Meta devolvió `Unsupported post request` porque faltaba `SAINSA_WA_PHONE_ID`. Se configuró el ID observado `1061105757076138` en `/docker/n8n/sainsa.env` y se recreó solo n8n. |
| 7/12 | `Send Staff Text`, ejecución 4639 | El nodo publicado usó `WhatsApp account 2` y falló por autenticación. El evento de la API quedó en `failed`; no se confirmó entrega. SAINSA eligió `WhatsApp account` para envíos. |
| 9/12 | Calendarios de sede y domicilio | Creación y cancelación en ambas agendas; reprogramación de una cita de sede de 08:00 a 08:30; sincronización `synced`. Las tres citas de prueba quedaron canceladas. Véase [n8n-flows.md](n8n-flows.md). |
| 10/12 | Estado de flujos | Entrada, cola y recordatorios figuran `Published` en n8n. |
| 10/12 | Contenido persistido | PostgreSQL devolvió 18 servicios activos, Sede Aurora, siete documentos publicados, dos borradores y 13 fragmentos RAG. Los tres servicios `DEMO` quedaron inactivos. |

## Límites operativos

- La publicación de un flujo y una ejecución global `Succeeded` no demuestran la entrega de un mensaje: revisar el nodo de Meta y el estado del evento en la API. Comprobar la credencial de cada nodo de salida antes de reintentar el evento fallido; el portal exige confirmar que Meta no lo entregó.
- El PDF se carga ya protegido por SAINSA. La API valida tipo y tamaño, pero no comprueba criptográficamente su contraseña. La entrega por WhatsApp después de la respuesta del paciente todavía necesita una prueba completa.
- El contenido clínico, la plantilla de aviso de resultados, los recordatorios y los plazos de conservación requieren aprobación de SAINSA. El panel mantiene rótulos fijos del entorno piloto.
- El checkout original de trabajo (`C:\Users\User\Downloads\LauraAI`) estaba un commit por delante y seis por detrás de `origin/main` el 10/12. Antes de regenerar flujos desde ese checkout, sincronizarlo y comparar los JSON con la versión publicada en n8n.

En diciembre de 2026 Chrome clasificó temporalmente el dominio de Netlify como «Peligroso» y se presentó un reporte de página legítima a Google. El estado actual de esa clasificación no se verificó en esta actualización documental; no ignorar una advertencia del navegador si reaparece.
