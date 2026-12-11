# Etapa 2 V2: implementación y pendientes reales

**Corte:** 11 de diciembre de 2026. Trabajo en la rama `codex/sainsa-v2`; ningún cambio de esta etapa está desplegado.

## Implementado y verificado localmente

- `db/004_v2_commercial.sql` extiende `services` sin crear una segunda fuente de precios. `v2_exams` guarda código, elegibilidad domiciliaria y metadatos; `v2_packages` vincula los paquetes al servicio existente; `v2_package_components` declara sus exámenes; `v2_quotes` y `v2_quote_items` conservan cotizaciones y precios de cada elemento.
- `GET /api/integration/v2/catalog/search` busca exámenes activos por nombre, código y sinónimos, con tolerancia básica a errores de escritura. Devuelve coincidencias ambiguas para aclaración; no inventa tarifas ni preparaciones sin aprobar.
- `POST /api/integration/v2/quotes`, `GET /quotes/:id` y `POST /quotes/:id/items` crean, consultan y modifican cotizaciones vinculadas al contacto. El cálculo usa centavos enteros derivados del `numeric` de PostgreSQL. Una alternativa de paquete se muestra sin aplicarla automáticamente, con ahorro calculado y aviso si incluye exámenes adicionales. En domicilio, el total queda `null` hasta disponer de una tarifa de cobertura autorizada.
- `GET/PATCH /api/integration/v2/conversations/:id/state` implementa lectura y actualización de memoria persistente con versión esperada. Rechaza escrituras obsoletas y conversaciones en modo humano. Solo permite campos definidos por el contrato.
- `PUT /api/v2/content/exams/:id` y `/packages/:id` permiten a Administración vincular servicios existentes con códigos, sinónimos y componentes de paquete; exigen sesión y registran auditoría.
- `v2_coverage_zones` y `POST /api/integration/v2/coverage/check` validan municipio, barrio, dirección y elegibilidad domiciliaria antes de sumar una tarifa configurada. Una zona no aprobada deja el total vacío. La vista Contenido permite editar exámenes, componentes de paquete y zonas de prueba mediante los contratos administrativos.
- `db/005_v2_knowledge.sql` y `POST /api/integration/v2/knowledge/retrieve` hacen búsqueda textual sobre documentos publicados, vigentes y permitidos. Devuelven título, versión, fragmento y confianza; una preparación clínica sin aprobación o un documento vencido no se recupera. Si falta evidencia, la respuesta indica transferencia a Recepción. Falta añadir embeddings a esta recuperación para cumplir la búsqueda híbrida del WF-03.
- Pruebas con datos ficticios verificaron búsqueda con error ortográfico, tres exámenes, suma exacta, paquete alternativo sin cobro doble, eliminación de un examen, cotización vencida, domicilio sin tarifa inventada, versión obsoleta y pausa humana.

## Pendientes de la etapa 2

- **WF-02 a WF-07, WF-09, WF-10, WF-12 y WF-13:** aún no existen sus JSON V2 funcionales. El gateway WF-01 solo persiste y todavía no invoca un orquestador que responda al paciente.
- **Contenido comercial:** la base del piloto mantiene paquetes en `services`, pero todavía no se han vinculado los registros reales al modelo `v2_packages` ni se han cargado tarifas autorizadas de exámenes individuales o cobertura. No presentar precios de prueba como precios reales.
- **Citas:** cobertura, franjas domiciliarias, capacidad logística, cambio de modalidad y sincronización Calendar V2 requieren contratos y pruebas adicionales. El evento `calendar.delete` de una cancelación V2 permanece pendiente hasta que exista WF-12; no ejecutar esa operación con pacientes.
- **Resultados:** la entrega V2 sigue deshabilitada conceptualmente hasta validar identidad, autorización y acceso clínico. No se ha cambiado la entrega V1 publicada.
- **RAG:** falta indexación por versiones y recuperación híbrida validada. La recuperación textual ya excluye borradores, documentos vencidos y preparaciones no aprobadas; los embeddings todavía no se integran en este contrato.
- **Validación:** faltan escenarios E2E con Meta, Calendar, OpenAI, concurrencia de cotizaciones, pruebas de seguridad, manuales de operación completos y un corte exclusivo de V1 a V2.

**Estado:** avance parcial de la etapa 2. El PR debe permanecer en borrador; no fusionar ni desplegar por este avance.
