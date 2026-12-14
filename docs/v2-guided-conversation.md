# Conversación guiada V2

La API compone las respuestas de WhatsApp con datos vigentes. WF-02 de n8n clasifica y enruta; OpenAI no redacta precios, horarios, preparaciones ni confirmaciones. El asistente responde primero la pregunta, luego invita brevemente a agendar. Los nombres de servicios, tarifas y sedes salen del catálogo; solo se muestran preparaciones marcadas como aprobadas clínicamente.

## Reserva

El paciente puede mencionar examen, fecha, hora y modalidad en un mismo mensaje. La API conserva los datos disponibles, valida la cobertura domiciliaria y suma una tarifa de desplazamiento por visita. Ofrece hasta cinco horarios legibles; el paciente elige por hora o número de opción. El código de seis dígitos permanece como compatibilidad interna, pero no se pide al paciente. Se confirma el nombre completo una sola vez y se presenta un resumen con exámenes, modalidad, dirección cuando aplica, horario y total. Solo «sí, confirmo» tras ese resumen crea la cita. Antes de reservar se revalidan tarifa, cupo, duración, cobertura y vencimiento de la oferta. La cita almacena todos los ítems y la cotización utilizada.

Para varios exámenes se suman las duraciones configuradas. La disponibilidad y la confirmación comprueban todo el intervalo; las agendas con regla específica para un servicio no se usan para una combinación. Si no hay un cupo suficiente se transfiere a Recepción. Un paquete y un examen ya incluido en él se cotizan una sola vez. La reprogramación conserva la duración de la cita.

Las preguntas intermedias sobre precio, horario o entrega de resultados conservan la reserva pendiente. La atención humana mantiene el bot en pausa; al devolver o cerrar se limpian los datos de reserva y se conserva solo el tema general. Una respuesta «sí» no activa una reserva sin resumen ni envía resultados salvo que exista un aviso vigente y la etapa de reserva lo permita.

## Despliegue y pruebas

Aplicar `db/012_v2_guided_booking.sql` antes de actualizar la API. Regenerar WF-02 con `npm run n8n:v2:build` y comparar el JSON con la versión publicada antes de importarlo. Validar primero en el n8n aislado y después en WhatsApp y ambos calendarios de prueba. Ejecutar `npm run typecheck`, `npm run build` y `npm run test:v2:local`. Las pruebas locales cubren cotización e invitación, interrupción, varios exámenes en una cita, duración y solapamiento, total domiciliario, confirmación explícita, precio cambiado y ausencia de duplicados.

El 14 de diciembre de 2026 se aplicó la migración y se reconstruyó la API en el entorno aislado. WF-02 se importó conservando su ID y credenciales y permaneció inactivo. Una ejecución manual del flujo procesó una consulta sintética de SALUD RENAL y respondió con el precio publicado de $ 50.000; una segunda ejecución con «Sede» retomó la conversación y preguntó por la fecha. La instancia aislada de n8n volvió a iniciarse después de cada ejecución. No se envió ningún mensaje real por WhatsApp durante esta prueba.
