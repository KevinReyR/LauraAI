# Conexión del contenido existente con el catálogo V2

**Implementación:** 12 de diciembre de 2026. Esta nota describe las fuentes ya cargadas en la plataforma; no sustituye la aprobación institucional de tarifas o preparaciones.

| Contenido | Fuente editable en el panel | Uso en V2 |
| --- | --- | --- |
| 18 paquetes con precio | `services` | `db/009_v2_legacy_catalog.sql` vincula los ID existentes a `v2_packages`. El precio se lee siempre de `services`; `is_test` conserva `priceApproved=false`. |
| Componentes publicados de paquetes | Documento «Paquetes de salud: componentes publicados» | `/integration/v2/catalog/packages` expone `publishedComponents` como texto documental. No se crean relaciones clínicas individuales no verificadas. |
| 189 nombres de exámenes | Documento publicado con el Anexo A | `/integration/v2/catalog/search` y el orquestador leen los nombres en cada solicitud. Son referencias informativas sin precio, preparación ni habilitación de reserva. Una edición y republicación en el panel se refleja de inmediato. |
| Servicios generales | Documento «Servicios: alcance y límites del catálogo web» | Las tres categorías publicadas, incluido electrocardiograma, aparecen como referencias informativas sin precio ni reserva automática. |
| Sedes y horarios | `locations` | `/integration/v2/catalog/locations` y las respuestas de ubicación/horario del orquestador leen los registros activos directamente. |
| Documentos generales y FAQ | `knowledge_documents` | La migración 009 encola la indexación V2 de las versiones publicadas antes de WF13. Nuevas publicaciones ya generan este evento desde el panel. Las preparaciones no aprobadas y los borradores siguen excluidos. |

## Límites de datos

- La página pública no mostró precios individuales para los 189 exámenes. No se crean servicios con precio cero ni se permite cotizarlos o reservarlos automáticamente a partir del Anexo A.
- Las 18 tarifas de paquetes permanecen marcadas como `is_test`; el asistente informa que Recepción debe confirmar el valor vigente.
- Los componentes del documento son texto publicado, no una equivalencia verificada con códigos de examen V2. Las alternativas automáticas de paquetes requieren componentes estructurados y tarifas aprobadas.
- La sede y su horario reflejan el contenido del panel; SAINSA debe confirmar la divergencia de cierre vespertino indicada en el inventario web.

## Verificación

`npm run typecheck`, `npm run build`, `npm run n8n:v2:build` y `npm run test:v2:local` cubren migración idempotente, exámenes y servicios sin precio, edición del documento, paquetes, consulta de sede, indexación de fragmentos largos y lotes de documentos.

El 12/12/2026, la validación aislada confirmó 18 paquetes con componentes publicados, respuesta de hemograma y Sede Aurora, ocho documentos indexados en 19 fragmentos y los ocho eventos de indexación en `done`. Después de esa validación, producción confirmó 18 paquetes, una sede activa y siete documentos indexados en 18 fragmentos, con siete eventos en `done`. La consulta V2 de conocimiento devolvió como primera fuente «SAINSA IPS: identidad, sede y canales». Los precios de todos los paquetes siguen con `priceApproved=false`.
