# Memoria conversacional V2

## Alcance

La API conserva en `conversation_state.last_topic` el último tema administrativo por conversación de WhatsApp. El tema persiste entre días hasta que el paciente cambie de asunto o pida empezar de nuevo. El registro contiene solo un tipo, una etiqueta breve y, cuando aplica, identificadores de catálogo o cita. No guarda el texto completo del chat, contraseñas, PDF ni contenido clínico como memoria de contexto.

Temas admitidos: servicios y paquetes, citas, sedes, información administrativa y consulta de resultados. Los mensajes breves se resuelven con el tema anterior. Un saludo retoma el tema válido sin ejecutar acciones pendientes. La consulta de catálogo vuelve a comprobar que el servicio o documento siga activo antes de responder; una cita mencionada en un saludo debe seguir confirmada y futura.

WF-02 obtiene el estado mediante la API interna y envía al clasificador únicamente `kind` y `label`. La API decide la respuesta y valida los datos oficiales. La memoria no autoriza la entrega de resultados ni sustituye la comprobación de identidad y las reglas de privacidad existentes.

## Intervención humana

Durante la atención humana el bot permanece pausado. Al cerrar o devolver la conversación, se limpian selección, cotización, cita y confirmación pendientes. Se conserva únicamente el tema general; cualquier nueva acción consulta de nuevo el estado actual.

## Despliegue y verificación

1. Aplicar `db/010_v2_conversation_memory.sql` antes de actualizar la API.
2. Actualizar la API y WF-02 conservando su credencial `OpenAi account`.
3. Ejecutar `npm run test:v2:local`, `npm run typecheck` y `npm run n8n:v2:build`.
4. Verificar en el entorno aislado: preguntar por un examen, saludar al día siguiente, preguntar «¿lo hacen?» y «¿cuánto cuesta?», cambiar a sedes y comprobar que la pregunta siguiente no hereda el examen anterior. Probar cierre y devolución de atención humana.

La retención y eliminación de conversaciones y de esta memoria siguen pendientes de la política institucional de SAINSA. Hasta que se apruebe, no hay borrado automático basado en antigüedad.
