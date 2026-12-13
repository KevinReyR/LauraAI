# Conexión del contenido existente con el catálogo V2

**Implementación:** 12 de diciembre de 2026. Esta nota describe las fuentes ya cargadas en la plataforma; no sustituye la aprobación institucional de tarifas o preparaciones.

| Contenido | Fuente editable en el panel | Uso en V2 |
| --- | --- | --- |
| 18 paquetes con precio | `services` | `db/009_v2_legacy_catalog.sql` vincula los ID existentes a `v2_packages`. El precio se lee siempre de `services`; `is_test` conserva `priceApproved=false`. |
| Componentes publicados de paquetes | Documento «Paquetes de salud: componentes publicados» | `/integration/v2/catalog/packages` expone `publishedComponents` como texto documental. No se crean relaciones clínicas individuales no verificadas. |
| 189 nombres de exámenes | Documento publicado con el Anexo A | `/integration/v2/catalog/search` y el orquestador leen los nombres en cada solicitud. Son referencias informativas sin precio, preparación ni habilitación de reserva. Una edición y republicación en el panel se refleja de inmediato. |
| Sedes y horarios | `locations` | `/integration/v2/catalog/locations` y las respuestas de ubicación/horario del orquestador leen los registros activos directamente. |
| Documentos generales y FAQ | `knowledge_documents` | La migración 009 encola la indexación V2 de las versiones publicadas antes de WF13. Nuevas publicaciones ya generan este evento desde el panel. Las preparaciones no aprobadas y los borradores siguen excluidos. |

## Límites de datos

- La página pública no mostró precios individuales para los 189 exámenes. No se crean servicios con precio cero ni se permite cotizarlos o reservarlos automáticamente a partir del Anexo A.
- Las 18 tarifas de paquetes permanecen marcadas como `is_test`; el asistente informa que Recepción debe confirmar el valor vigente.
- Los componentes del documento son texto publicado, no una equivalencia verificada con códigos de examen V2. Las alternativas automáticas de paquetes requieren componentes estructurados y tarifas aprobadas.
- La sede y su horario reflejan el contenido del panel; SAINSA debe confirmar la divergencia de cierre vespertino indicada en el inventario web.

## Verificación

`npm run typecheck`, `npm run build` y `npm run test:v2:local` cubren migración idempotente, nombre de examen sin precio, edición del documento, paquetes y consulta de sede. La comprobación conectada en el VPS se anota tras el despliegue.
