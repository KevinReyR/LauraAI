# Contratos de la etapa 1 de SAINSA V2

**Estado:** en desarrollo, sin despliegue. Todas las rutas llevan el prefijo `/api/integration/v2`, aceptan JSON y exigen `X-Workflow-Secret`. Los errores usan códigos HTTP y `{ "error": "mensaje seguro" }`. Ningún workflow V1 llama estas rutas.

| Método y ruta | Entrada principal | Salida y regla |
| --- | --- | --- |
| `POST /inbound` | `{events:[{eventType:"message",externalId,phone,messageType,body?,interactiveId?,name?}]}`; `eventType:"status"` se ignora | `{items:[...]}` con `messageId`, `conversationId`, `contactId`, `duplicate`, `mode`, `processingStatus`, `supported`. Máximo 100 eventos. Cada mensaje se persiste por separado bajo bloqueo por contacto. |
| `POST /messages/claim` | `{limit?:1..100}` | `{items:[...]}`. Reclama como máximo un mensaje pendiente por conversación; excluye modo humano; emite `processing_token` y `processing_locked_until`. |
| `POST /messages/:id/complete` | `{claimToken,success,errorCode?}` | `{success,status}`. Exige token y plazo vigentes. `processed` evita otra respuesta al mismo mensaje; `failed` permite recuperación hasta cinco intentos. |
| `POST /conversations/:id/handoff` | `{requestId,reason,correlationId?}` | `{success,mode:"human",alreadyHuman}`. Motivos enumerados en el código. Actualiza modo, auditoría y aviso al personal en una transacción. No informa asignación de asesor. |
| `POST /outbox/claim` | `{limit?:1..100}` | `{items:[...]}` con token y vencimiento. Reclamo atómico con `SKIP LOCKED` y prioridad. |
| `POST /outbox/:id/complete` | `{claimToken,success,externalId?,errorCode?,retryable?}` | `{success,status,retryable}`. Meta requiere ID de mensaje para aceptación y Calendar ID de evento para `calendar.upsert`. Un fallo de WhatsApp nunca se reintenta automáticamente. |
| `POST /incidents` | `{workflowName,errorCode,severity,correlationId?}` | `{success,id}`. Solo registra campos permitidos; no acepta el texto bruto del error ni datos del paciente. |
| `GET /metrics` | Sin cuerpo | Recuentos de mensajes de las últimas 24 horas, eventos V2 pendientes y fallidos, antigüedad del más antiguo e incidentes críticos. No expone datos de pacientes. |
| `GET /api/operations/v2/monitoring` | Sesión de Administración o Recepción | Recuentos de cola y últimos 25 incidentes técnicos para la vista Integraciones. |
| `POST /appointments/:id/cancel/prepare` | `{phone}` | `{requestId,code,expiresInSeconds:600,message}`. Solo para una cita futura y activa del contacto. No cancela aún. |
| `POST /appointments/:id/cancel/confirm` | `{phone,requestId,code}` | Cancela únicamente con código vigente, máximo cinco intentos y versión de la cita sin cambios. Registra evento Calendar V2 y auditoría en la misma transacción. |

## Límites y validación pendiente

- `messageType` reconoce `text`, `button`, `list` y `flow_response`; los demás se almacenan con `supported:false` para responder de forma controlada cuando exista el gateway V2. Audios, imágenes y documentos todavía no se procesan.
- El resultado exitoso de Meta significa *aceptado*, no *entregado*. Falta conciliación con los estados de Meta.
- La cola V2 no debe consumir simultáneamente los mismos eventos que el worker V1. El cambio de consumidor necesita una prueba de migración y un corte controlado.
- Mensajes y eventos tienen `consumer_version`: la V1 conserva el valor 1 y solo las rutas nuevas crean y reclaman la versión 2. El WF-11 de esta etapa reclama únicamente `staff.notification`, que equivale a hacer visible la conversación en modo humano en el portal; los demás tipos V2 esperan los handlers de la etapa 2.
- El almacenamiento de estado existe, pero WF-02 todavía no lo lee ni actualiza. La transferencia humana consulta `conversations.mode` como fuente vigente.
- Falta validar concurrencia de múltiples consumidores, fallo de red tras una respuesta externa y recuperación del bloqueo vencido. Las pruebas locales usan únicamente datos ficticios.
