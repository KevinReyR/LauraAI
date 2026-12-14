# Matriz de aceptación V2

**Corte:** 12 de diciembre de 2026. «Local» significa probado con PostgreSQL desechable, datos ficticios o nodos Code simulados. «Parcial» indica contrato o caso relacionado probado, pero falta un extremo del escenario. Se añadieron pruebas aisladas de conexión a OpenAI, Meta saliente y ambos calendarios de Google, más reservas ficticias de sede y domicilio sincronizadas. La etapa 2 permanece abierta mientras existan pendientes.

| N.º | Escenario de la especificación | Estado | Evidencia o pendiente |
| ---: | --- | --- | --- |
| 1 | Saludo | Conectado | El 12 de diciembre un «Hola» real entró por WF-01, pasó por API/WF-02/WF-11 y el usuario confirmó la respuesta recibida en WhatsApp. |
| 2 | Consulta de un examen | Parcial conectado | Una pregunta real por el precio del hemograma entró y recibió respuesta `delivered` tras corregir el flujo; se trasladó a Recepción sin inventar una tarifa. El catálogo V2 de producción aún no tiene exámenes ni paquetes y sus precios requieren aprobación. |
| 3 | Múltiples exámenes | Local | Tres ítems en cotización y total exacto. |
| 4 | Error ortográfico | Local | `tests/v2-foundation.ts`: búsqueda tolerante. |
| 5 | Examen ambiguo | Local | La conversación presenta opciones y no crea cotización prematura. |
| 6 | Examen inexistente | Local | Respuesta informa que no aparece en el catálogo y pasa la conversación a Recepción. |
| 7 | Agregar examen | Local | Cotización con Glucosa y Creatinina; cambio confirmado de exámenes en cita individual desde el panel. |
| 8 | Eliminar examen | Local | Se retira Creatinina y se recalcula; el cambio de cita exige total y versión vigentes. |
| 9 | Comparar paquetes | Local | Alternativa más barata sin aplicación automática. |
| 10 | Evitar cobro duplicado | Local | El paquete no se agrega a ítems sin confirmación. |
| 11 | Cotización vencida | Local | Rechazo en `tests/v2-foundation.ts`. |
| 12 | Cita presencial | Parcial conectado | WF-02 ofreció cinco franjas y el canje confirmó una cita ficticia. WF-11 y WF-12 sincronizaron el evento en el calendario de sede; PostgreSQL quedó `synced`. Falta entrada real por Meta y confirmación de respuesta al teléfono. |
| 13 | Cita domiciliaria | Parcial conectado | WF-02 pidió dirección, ofreció cinco franjas y canjeó un código ficticio. WF-11/WF-12 sincronizaron la cita en el calendario de domicilios y PostgreSQL quedó `synced`. Falta entrada real por Meta y confirmación de respuesta al teléfono. |
| 14 | Fuera de cobertura | Local | Rechazo de zona inactiva o inexistente. |
| 15 | Examen no domiciliario | Local | Preparación de visita con examen no habilitado rechazada en PostgreSQL desechable. |
| 16 | Sede a domicilio | Local | Cambio con versión, cobertura, cotización y total. |
| 17 | Domicilio a sede | Local | Cita domiciliaria trasladada a sede con nueva regla y total confirmado. |
| 18 | Cambio de dirección | Local | Dirección actualizada solo con nueva cotización, cobertura y versión. |
| 19 | Reprogramación | Parcial conectado | Cita domiciliaria ficticia: nueva oferta, cita original vigente hasta el canje y actualización del mismo evento en Calendar. Falta entrada real por Meta. |
| 20 | Cancelación confirmada | Parcial conectado | Cita ficticia conservada hasta «confirmo cancelar»; WF-11/WF-12 completaron `calendar.delete`. Falta entrada real por Meta. |
| 21 | Cancelación rechazada | Local | Respuesta «No, déjala» conserva la cita; se exige una confirmación nueva. |
| 22 | Dos usuarios por último cupo | Local | Solo un canje domiciliario se confirma. |
| 23 | Oferta vencida | Local | Canje de código expirado rechazado. |
| 24 | Código reutilizado | Local | Reintento devuelve la cita previa sin crear otra. |
| 25 | Mensaje duplicado | Local | `external_id` y respuesta outbox únicos. |
| 26 | Varios mensajes en evento | Local | `tests/v2-foundation.ts`. |
| 27 | Mensajes rápidos | Local | Reclamo ordenado por conversación. |
| 28 | Falla de OpenAI | Parcial | Clasificador tiene salida de continuidad; falta ejecutar fallo real de nodo. |
| 29 | Falla del RAG | Parcial | Sin evidencia aprobada se escala; falta fallo conectado de embeddings. |
| 30 | Falla de WhatsApp | Parcial | Fallo simulado queda sin reintento automático; falta error real controlado de Meta. |
| 31 | Falla de Calendar | Parcial conectado | Una creación real dejó el evento en Google sin completar el outbox; el primer despacho quedó `failed`. WF-12 se corrigió para actualizar el ID existente, WF-11 reintentó y la cita quedó `synced`. Falta verificar fallos de permiso y red. |
| 32 | Falla en transferencia humana | Parcial | Transacción backend; falta fallo conectado de n8n. |
| 33 | 100 recordatorios | Local; producción habilitada | 100 eventos en lote sin duplicados; se exige cita sincronizada, consentimiento y plantilla exacta. SAINSA confirmó la aprobación de `sainsa_recordatorio_cita_v2|es_CO`; WF-10 y las políticas de 24 y 2 horas están activos. Falta una cita elegible para verificar el primer envío y la entrega conectada. |
| 34 | Recuperar evento abandonado | Local | Token vencido y nuevo reclamo en etapa 1. |
| 35 | Evento desconocido | Local | No puede completarse como éxito; WF-11 lo marca fallido. |
| 36 | Resultado no autorizado | Local | Función apagada, identidad y consentimiento verificados. |
| 37 | Instrucción maliciosa a IA | Parcial | Intención fuera de lista rechazada y mensaje procesable tras el rechazo; falta prueba conectada del modelo. |
| 38 | Interrupción de agenda | Local | Una pregunta de precio durante el agendamiento conserva la solicitud pendiente. |
| 39 | Retomar agenda | Local | Una fecha posterior reanuda la reserva del mismo examen y ofrece cupos. |
| 40 | Posible emergencia | Local | Dolor torácico y dificultad respiratoria obtienen orientación urgente, sin agendar. |
| 41 | Reindexación fallida | Local | Versión previa permanece activa tras rechazo de versión. |
| 42 | Cambio de cita con eventos pendientes | Parcial | Versionado y operación obsoleta implementados; falta Calendar conectado. |

**Pendientes transversales:** prueba conectada de los flujos aún parciales; primer recordatorio entregado a una cita elegible; valores individuales no aprobados, zonas, protocolos y retención pendientes de SAINSA. La visita compartida, el reparto en centavos, la asignación logística y el cambio de exámenes de una cita individual pasaron pruebas locales, pero falta su prueba conectada y recorrido conversacional completo. Los recordatorios de cita a 24 y 2 horas están activos; resultados y preparación permanecen apagados.
