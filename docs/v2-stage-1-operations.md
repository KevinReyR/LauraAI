# Operación y reversión de la etapa 1 V2

La etapa 1 se entrega **sin despliegue ni activación**. Su API y cuatro JSON son artefactos para revisión. La conversación con pacientes sigue en los workflows V1 publicados hasta validar la etapa 2 y el corte.

## Artefactos y configuración

1. Ejecutar `npm ci`, `npm run typecheck` y `npm run n8n:v2:build` en un checkout de `codex/sainsa-v2`.
2. Aplicar `db/001_core.sql` y `db/003_v2_foundation.sql` primero en una base de prueba. `npm run migrate` aplica ambos sobre una base configurada; `db/002_pgvector.sql` sigue separado por requerir `pgvector`.
3. Configurar `DATABASE_URL`, `REDIS_URL`, `WEB_ORIGIN`, `WORKFLOW_SECRET` y `SAINSA_API_BASE` en el entorno correspondiente. No colocar valores reales en JSON. Los cuatro workflows están en `workflows/v2/` con `active:false`.
4. En un entorno aislado de n8n, seleccionar la credencial del disparador WhatsApp de la aplicación Meta y el secreto compartido por variables de entorno. WF-01 usa el número exclusivo de pruebas. No activar ese disparador mientras V1 reciba el mismo número.
5. WF-08 recibe `requestId`, `conversationId` y `reason`. WF-11 solo procesa avisos internos de handoff. WF-14 registra un código de error y correlación, sin texto bruto ni documentos clínicos, y comprueba la cola cada 15 minutos. Las incidencias se consultan en **Integraciones** del portal con sesión autorizada.

## Pruebas y límites

- `tests/v2-foundation.ts` requiere una base **desechable** cuyo nombre contenga `sainsa_v2_test_`. La suite prueba varios mensajes por evento, deduplicación, aislamiento V1/V2, orden, handoff, reclamo concurrente, recuperación de bloqueo, error desconocido, métricas y cancelación con confirmación.
- `scripts/test-n8n-v2-stage1.mjs` ejecuta los nodos Code con eventos ficticios. El validador comprueba JSON, conexiones, código y expresiones. Esto **no reemplaza** la importación ni ejecución en la versión instalada de n8n.
- No se ha comprobado envío real de Meta ni Calendar en V2. WF-01 persiste y no responde aún; WF-02 pertenece a la etapa 2. Los eventos de Calendar y otros tipos V2 esperan sus handlers de la etapa 2. No activar workflows V2 para pacientes con este estado.

## Reversión

- Si una prueba aislada falla, desactivar los workflows V2 y detener el consumidor V2. Los workflows V1 permanecen independientes porque mensajes y eventos tienen versiones de consumidor distintas.
- No borrar tablas ni columnas V2 durante una reversión operativa; podrían contener eventos de prueba pendientes. Conservar una copia de la base antes de cualquier migración fuera del entorno desechable.
- La activación futura requiere una lista de verificación de cambio, copia de seguridad, ventana de corte, prueba de extremo a extremo y confirmación de que solo un gateway consume el número de WhatsApp.
