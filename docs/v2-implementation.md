# SAINSA IPS V2: diagnóstico inicial y etapa 1

**Estado vigente de la etapa 2:** [v2-stage-2-progress.md](v2-stage-2-progress.md). Este documento conserva el diagnóstico y las verificaciones originales de la etapa 1; sus apartados «pendiente» no deben usarse como estado actual del proyecto.

**Especificación:** `SAINSA_IPS_Prompt_Maestro_Codex_V2.md`, recibida el 10 de diciembre de 2026. Este archivo registra únicamente cambios y verificaciones observables en la rama `codex/sainsa-v2`. Nada de esta rama está desplegado ni activado en n8n.

## Dos etapas de entrega

| Etapa | Alcance | Criterio de salida |
| --- | --- | --- |
| **1. Fundamentos seguros** | Diagnóstico; WF-01 gateway, WF-08 handoff, WF-11 outbox y WF-14 observabilidad; estado conversacional y contratos comunes; corrección de confirmaciones críticas; pruebas de migración, deduplicación, orden, concurrencia, recuperación y privacidad. | Workflows V2 importables pero inactivos, backend probado con datos ficticios y sin competir con V1. |
| **2. Recepción inteligente completa** | WF-02 a WF-07 y WF-09, WF-10, WF-12, WF-13; catálogo de exámenes, paquetes y cotizaciones; cobertura y logística; citas y Calendar; resultados con controles V2; RAG; portal, 42 escenarios y manuales. | Pruebas simuladas y E2E de las integraciones, controles de privacidad aprobados, plan de despliegue y reversión. La activación requiere una validación separada. |

La implementación local de la etapa 1 está terminada dentro del alcance delimitado abajo. **No está validada en el n8n del VPS ni activada.** La división conserva el orden de la especificación: primero confiabilidad y seguridad, después inteligencia comercial, citas, resultados y validación integral.

## Fase 0: inventario y compatibilidad

- **Stack:** Fastify 5 y TypeScript en `apps/api`; React/Vite en `apps/web`; PostgreSQL y Redis; tres workflows n8n generados por `scripts/build-n8n-workflows.mjs` y `scripts/build-n8n-reminders.mjs`.
- **Persistencia existente:** `db/001_core.sql` define contactos, conversaciones, mensajes, servicios, sedes, documentos, reglas de cupos, citas, ofertas, resultados, outbox y auditoría. `db/002_pgvector.sql` agrega fragmentos semánticos. Las citas y eventos de Calendar tienen una sola fuente oficial en PostgreSQL.
- **Contratos existentes:** `/api/integration/inbound`, `/outbound`, `/catalog`, `/appointments`, `/offers`, `/offers/redeem`, `/outbox/claim`, `/outbox/:id/complete`, `/reminders/enqueue` y `/knowledge/search`. Las rutas están en `apps/api/src/routes/integration.ts`. La autenticación de workflows usa `X-Workflow-Secret`.
- **Reutilizable:** deduplicación por `external_id`, cupos con bloqueo de la regla, ofertas vencibles, pausa humana, outbox transaccional para citas, catálogos y RAG, separación de calendarios y pruebas de comportamiento V1. Los tres JSON V1 permanecen desactivados en el repositorio.
- **Brechas observadas:** V1 reclama un evento por llamada; los envíos de WhatsApp no tienen conciliación confiable ante resultado incierto; no hay cotizaciones ni cobertura domiciliaria; la memoria es contexto reciente de mensajes, no estado versionado; el modelo de servicios no distingue exámenes y paquetes; resultados V1 usan un PDF protegido y número verificado, sin el control adicional de acceso exigido por V2; el endpoint V1 de cancelación no exige confirmación explícita en el contrato HTTP. Las pruebas E2E reales de Meta y resultados siguen pendientes.

## Fase 1: avance en esta rama

- `db/003_v2_foundation.sql` agrega `conversation_state`, seguimiento de procesamiento de mensajes, metadatos de prioridad y bloqueo de outbox e incidentes técnicos. Es aditiva e idempotente. `npm run migrate` la ejecutará después del esquema base. **No se ha ejecutado en el VPS.**
- `/api/integration/v2/outbox/claim` reclama hasta 100 eventos con `FOR UPDATE SKIP LOCKED`, token de reclamo, plazo de bloqueo y prioridad. La consulta preserva la invalidación de recordatorios de citas obsoletas.
- `/api/integration/v2/outbox/:id/complete` exige el token vigente y un identificador externo cuando Meta acepta un mensaje o Calendar crea/actualiza un evento. Un tipo desconocido no puede marcarse exitoso. Los fallos de WhatsApp no se reintentan automáticamente por el riesgo de duplicado; los demás fallos marcados como transitorios usan espera progresiva y un máximo de cinco intentos.
- `/api/integration/v2/inbound` procesa cada evento individualmente, ignora estados de entrega, deduplica por ID de Meta, conserva el tipo de mensaje y la respuesta interactiva, y serializa la persistencia por contacto. `/api/integration/v2/messages/claim` entrega un solo mensaje pendiente por conversación en cada tanda; `/messages/:id/complete` exige el token vigente y permite recuperar fallos. Las conversaciones en modo humano no entran en esta cola.
- `/api/integration/v2/conversations/:id/handoff` actualiza el modo humano, audita y encola aviso al personal en una transacción. `/api/integration/v2/incidents` registra solo campos técnicos permitidos, sin texto bruto del error. Los contratos están en [v2-stage-1-contracts.md](v2-stage-1-contracts.md).
- Los mensajes y eventos V2 llevan `consumer_version=2`; el valor por defecto 1 mantiene aislados los registros V1. Las rutas de reclamo V1 y V2 filtran su propia versión. WF-01, WF-08, WF-11 y WF-14 se generan en `workflows/v2/`, inactivos y sin secretos. WF-11 consume solo `staff.notification`; los demás handlers pertenecen a la etapa 2. WF-14 registra errores minimizados, evalúa la cola cada 15 minutos y registra una incidencia de degradación deduplicada por hora cuando hay fallos o antigüedad superior a 15 minutos. Los JSON V1 no se modificaron.
- La cancelación V2 usa preparación y confirmación explícita con código de 10 minutos, máximo cinco intentos y comparación de la versión de la cita dentro de PostgreSQL. Cancelación, auditoría y evento Calendar V2 se confirman en una transacción. No se cambió la ruta V1 publicada.
- La vista **Integraciones** del portal muestra recuentos e incidentes V2 a personal autorizado mediante `/api/operations/v2/monitoring`. El endpoint exige sesión de Administración o Recepción y solo devuelve códigos técnicos, sin cargas clínicas ni secretos.

## Verificación realizada

| Verificación | Resultado |
| --- | --- |
| `npm ci` | Correcto; 0 vulnerabilidades reportadas por npm. |
| `npm run typecheck` | API y portal correctos. |
| `npm run n8n:build` | Tres JSON V1 inactivos generados; validación estructural y pruebas de comportamiento existentes correctas. |
| Migraciones 001 y 003 en PostgreSQL 18 local | Correctas en una base desechable creada para la prueba y eliminada después. No se aplicaron al VPS. |
| `npx tsx tests/v2-foundation.ts` | Correcta: tres eventos en una llamada, estado de entrega ignorado, duplicado, orden por conversación, token de reclamo, transferencia humana, lote outbox, acuse de Calendar, evento desconocido e incidente sin datos del paciente. |
| `npm run n8n:v2:build` | Cuatro JSON V2 inactivos; validación de estructura, expresiones y comportamiento de normalización, lote e incidente sin contenido sensible. |
| Concurrencia y recuperación | Dos consumidores reclamaron 12 eventos distintos sin duplicados; un bloqueo vencido se recuperó con token nuevo y se rechazó el token antiguo. V1 y V2 solo reclamaron sus propias versiones. |
| Cancelación explícita V2 | Código erróneo conserva la cita; código correcto cancela una vez y encola `calendar.delete` V2; reutilización rechazada. Un fallo inicial por pérdida de precisión de timestamp fue corregido comparando versiones en SQL. |
| Monitoreo del portal | Endpoint rechazó acceso anónimo con 401 y aceptó sesión ficticia de Recepción con 200. |
| Importación y ejecución en n8n del VPS | **Pendiente:** no se importó ni activó ningún workflow V2 en el entorno conectado. |

## Orden de trabajo pendiente

1. **Cierre operativo de etapa 1:** revisar los cuatro JSON en un n8n aislado de prueba, confirmar credenciales, simular Meta y fallos de red, y verificar que la bandeja muestra el modo humano. No activar el gateway con el mismo número de V1. Los handlers de eventos comerciales, clínicos y Calendar permanecen para etapa 2.
2. **Fase 2**: WF-02 a WF-04, estado versionado operativo, FAQ híbrida, catálogo de exámenes y paquetes, cotizaciones en centavos enteros y pruebas de cálculo.
3. **Fase 3**: WF-05 a WF-07, WF-10 y WF-12, cobertura y logística domiciliaria, cambios de citas con versión, recordatorios por lotes y conciliación Calendar.
4. **Fase 4**: WF-09 y WF-13, controles adicionales de acceso a resultados y versiones de índices RAG. Mantener la entrega automática V2 deshabilitada hasta aprobación institucional y pruebas de privacidad.
5. **Fase 5**: 42 escenarios de prueba de la especificación, revisión de seguridad, manuales, plan de reversión y validación E2E con cuentas de prueba. Exportar 14 workflows V2 desactivados y activar solo después de validar el reemplazo exclusivo de los consumidores V1.

**Estado:** implementación parcial. No afirmar que V2 está lista ni activar rutas, workflows, entrega de resultados o recordatorios para pacientes reales sobre la base de estas verificaciones.
