# Entorno aislado de validación V2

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

Las credenciales y el saludo sintético no validan el webhook entrante real, la reserva, la reprogramación ni la sincronización integral. Los flujos permanecen inactivos y no se ha publicado una ruta de entrada para el entorno aislado.

## Pruebas por niveles

1. Confirmar salud de API y n8n, migraciones y datos de ejemplo; comprobar que no hay publicaciones ni puertos públicos nuevos.
2. Importar los flujos inactivos, resolver las referencias entre flujos y ejecutar casos manuales con eventos sintéticos y datos ficticios. Comprobar un solo mensaje de salida por evento, deduplicación y que el bot respete la pausa humana.
3. Con autorización específica para copiar credenciales, usar `copy-v2-validation-credentials.sh` con los cuatro ID en el orden entrada `WhatsApp OAuth account 2`, salida `WhatsApp account`, IA `OpenAi account`, agenda `Google Calendar account`. El script valida nombre e ID, transmite cada credencial directamente entre contenedores, importa solo esas cuatro y elimina copias temporales en texto claro. Luego usar `link-v2-validation-credentials.sh` con los mismos ID para actualizar únicamente los 14 flujos aislados y volver a verificar que estén inactivos. Confirmar el ID del número de prueba y el acceso de Google a los dos calendarios antes de las llamadas externas.
4. Solo después de verificar los pasos anteriores, habilitar temporalmente una entrada pública exclusiva de pruebas y coordinar el cambio de webhook de Meta del número de pruebas. Ejecutar los escenarios conectados, conciliar los ID de mensajes y eventos Calendar y restaurar el webhook anterior. No publicar V2 en el n8n actual ni habilitar resultados o recordatorios reales.

La etapa 2 se cierra únicamente con evidencia conectada de WhatsApp, OpenAI y ambos calendarios, además de la matriz de aceptación actualizada. `start-v2-validation.sh` por sí solo no completa esa prueba.
