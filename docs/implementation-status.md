# Estado actual del piloto SAINSA IPS

**Corte:** 10 de diciembre de 2026 (Colombia). Se distinguen hechos comprobados en el VPS, verificaciones anteriores y pruebas pendientes. No contiene contraseñas ni datos de pacientes.

## Resumen

| Área | Estado comprobado | Límite actual |
| --- | --- | --- |
| Portal y API | Portal en [Netlify](https://sensational-cat-5f1164.netlify.app/) y API en `https://api.srv1298580.hstgr.cloud`; ingreso administrativo y edición de contenido comprobados. | El portal conserva rótulos fijos de «Piloto», «Datos de prueba» y «Contenido ficticio». |
| Datos | PostgreSQL 17 con `pgvector` y Redis 8 en la pila aislada `sainsa-pilot`; el 10/12 se consultaron directamente las tablas del VPS. | El plazo de conservación de conversaciones, contactos y PDF sigue pendiente de SAINSA. |
| WhatsApp | Flujo de entrada publicado; se observaron mensajes y una cita confirmada desde el número exclusivo de pruebas. | Falta una regresión completa de conversación, reprogramación y entrega saliente tras los últimos ajustes. |
| Google Calendar | Dos agendas de prueba configuradas. En la verificación del 9/12 se crearon, reprogramaron y cancelaron citas de prueba; la sincronización terminó en `synced`. | No editar citas directamente en Calendar; el portal y la API controlan los cupos. |
| RAG | Flujo de cola publicado; siete documentos publicados y 13 fragmentos en `knowledge_chunks` comprobados el 10/12. | Dos documentos clínicos o históricos permanecen en borrador hasta aprobación. |
| Resultados y recordatorios | Rutas, permisos y cola implementados; pruebas locales de reglas y deduplicación. | Falta probar carga y envío de PDF protegido por WhatsApp. La última verificación de `SAINSA_REMINDERS_ENABLED` devolvió `false`; no se volvió a inspeccionar ese valor. |
| Reportes | La navegación existe en el portal. | Tablero gerencial y exportación a Excel aún son un marcador de segunda etapa. |

## Contenido cargado el 10 de diciembre

- **Servicios y precios:** 18 paquetes publicados en [la web de SAINSA](https://sainsaips.com/paquetes/) están activos con su precio en COP. Los tres servicios `DEMO` heredados se desactivaron; la consulta SQL devolvió 18 servicios activos. Los paquetes quedaron en la categoría técnica `clinico`, porque el esquema actual no tiene una categoría específica para paquetes. La duración obligatoria quedó en 30 minutos por defecto; SAINSA debe confirmar la duración real antes de usarla para la agenda.
- **Sede:** se actualizó la sede existente a **Sede Aurora**, Carrera 32 # 33-33, barrio La Aurora, Bucaramanga. Se cargó lunes a viernes 07:00–12:00 y 14:00–16:30, sábado 08:00–12:00 y domingo cerrado. La portada termina a las 16:30, pero la FAQ pública indica 17:00; el horario vigente requiere confirmación.
- **Conocimiento:** siete documentos están publicados: componentes de paquetes; identidad, sede y canales; alcance del catálogo; entrega de resultados por WhatsApp; atención administrativa y PQRS; catálogo de 189 exámenes; y preguntas frecuentes de atención y agenda. Dos documentos quedan en borrador: preparaciones clínicas y folleto de derechos y deberes de 2023. El flujo de cola procesó la reindexación y PostgreSQL mostró 13 fragmentos. Los 189 exámenes individuales no se cargaron como tarifas porque la web no publica sus precios.
- El detalle de origen, discrepancias y precios está en el [inventario del sitio](sainsaips-inventario-web-2026-12-10.md). El panel y la API siguen marcando los registros como datos del piloto; los rótulos visibles están escritos en el frontend y no se cambiaron durante la carga.

## Flujos y credenciales

- El 10/12 se comprobó en n8n que los tres flujos SAINSA figuran **Published**: [entrada](https://n8n.srv1298580.hstgr.cloud/workflow/A8vSXcgN04NIT-jKRGRW5), [cola WhatsApp, Calendar y RAG](https://n8n.srv1298580.hstgr.cloud/workflow/iqUdkU0mqYelUAZVzID7h) y [recordatorios](https://n8n.srv1298580.hstgr.cloud/workflow/vpclf901ivpkCRa_8rC60). Publicación no equivale a que cada rama haya pasado una prueba de extremo a extremo.
- El nodo `Create Calendar Event` de la cola publicada usa `Google Calendar account` y selecciona por `appointment.kind` el calendario de sede `73b6dd92334b25014358b8646d234f46865d5e1593ff7a3ef693650bd100c820@group.calendar.google.com` o el de domicilio `8838229b1b3bef1ca1eee5ef3824839226e60df6fe07b19e2061be54fab7416c@group.calendar.google.com`. La verificación de creación, cancelación y reprogramación del 9/12 está detallada en [n8n-flows.md](n8n-flows.md).
- SAINSA eligió `WhatsApp account` para los nodos de salida y `OpenAi account` para OpenAI. `WhatsApp account 2` falló por token y no debe usarse. El disparador de entrada usa la credencial OAuth de la aplicación Meta. El ID del número de prueba observado en el mensaje entrante es `1061105757076138`; se agregó a `SAINSA_WA_PHONE_ID` en el entorno de n8n el 7/12.
- La ejecución 4639 del 7/12 registró un fallo de autenticación de `Send Staff Text` cuando el nodo publicado usaba `WhatsApp account 2`; la API dejó ese evento en `failed`. Debe revisarse la credencial efectiva de cada nodo de salida y el estado del evento antes de reintentar, para evitar duplicados. Una ejecución general `Succeeded` de n8n no demuestra entrega de WhatsApp.
- El 9/12 se publicó en `origin/main` la corrección que conserva la intención y fecha al reprogramar, utiliza la cita existente, elimina el prefijo `[PILOTO SAINSA]` y fija un saludo cálido. Se comprobó que el flujo de entrada está publicado el 10/12, pero **no se repitió una conversación completa para confirmar que el comportamiento publicado corresponde a esa revisión**.

## Repositorio y despliegue

- El remoto es `KevinReyR/LauraAI`. Al consultar Git el 10/12, `origin/main` terminaba en `e824992` y el checkout original de trabajo (`C:\Users\User\Downloads\LauraAI`) estaba **un commit por delante y seis por detrás**. Esta actualización documental se preparó sobre `origin/main`; antes de importar cualquier flujo, comparar sus JSON con la versión publicada en n8n.
- El rediseño del portal está en el repositorio y el portal estaba accesible con una sesión administrativa durante la carga de contenido. La cuenta inicial `reinovalabs@gmail.com` existe; su contraseña no se documenta.
- La API vive en `/opt/sainsa-pilot` del VPS. PostgreSQL y Redis no publican puertos externos. `Dental Appointments` no se modificó. Consulte [vps-deployment.md](vps-deployment.md) para la historia de despliegue y [n8n-flows.md](n8n-flows.md) para el contrato de los flujos.

## Próximas verificaciones

1. Conversación completa por WhatsApp: saludo, consulta de precio real, reserva, segundo cambio de una cita existente, cancelación, intervención humana y retorno al asistente. Confirmar texto recibido y estado de entrega, no solo la ejecución de n8n.
2. Reconciliar el checkout original de trabajo con `origin/main` antes de regenerar allí los flujos. Revisar que todos los nodos salientes publicados usen `WhatsApp account` y el ID correcto del número exclusivo de pruebas.
3. Cargar un PDF ficticio ya protegido, avisar por plantilla aprobada, esperar la respuesta del paciente y comprobar la entrega de todos los PDF del aviso. La API valida formato y tamaño, pero no verifica criptográficamente la contraseña del PDF.
4. Aprobar la plantilla neutral de resultados, los textos clínicos de preparación y la política de conservación. Confirmar la vigencia de tarifas, horarios, canales y duración de paquetes. Mantener deshabilitados los recordatorios hasta esa aprobación.
5. Implementar y verificar el tablero gerencial y las exportaciones a Excel de la segunda etapa.

## Alcance de la verificación local

La versión local de la API y el panel compila y sus pruebas cubren cupos separados, último cupo, permisos de PDF, pausa humana, entrega limitada al aviso y deduplicación de recordatorios. La instalación local de PostgreSQL no tiene `pgvector` y Redis local no estaba disponible durante esas pruebas; la indexación RAG se comprobó en el VPS. Las pruebas locales no sustituyen la validación de las ramas de Meta y Calendar en el entorno de prueba.
