# Cobertura por polígonos
Administración abre Cobertura y añade tarifas en pesos enteros. Selecciona una tarifa, dibuja cada polígono y cierra el contorno sobre el primer vértice. Un clic en la zona permite editar vértices y cambiar la tarifa. Guardar borrador conserva la versión sin modificar precios públicos. Restaurar carga una copia editable. Publicar reemplaza la cobertura por barrios para nuevas consultas. Las versiones anteriores conservan sus importes.

El mapa sigue usando OpenStreetMap y Leaflet. El simulador calcula por clic o coordenadas independientes. Para verificar direcciones escritas, utilizar la vista separada de Google Geocoding. GOOGLE_GEOCODING_KEY se configura exclusivamente en deploy/.env. No se envían las coordenadas de Google al mapa ni al cálculo de tarifas. Geoapify deja de intervenir en direcciones escritas.

## Atención por WhatsApp

El asistente solicita dirección y municipio, nunca GPS. Ante un inmueble aproximado solicita confirmación con dos botones. Si falta el inmueble permite una corrección. Ante indisponibilidad técnica reintenta una vez sin consumir la corrección. El punto que el paciente comparte espontáneamente se sigue aceptando.

Para direcciones escritas Recepción debe verificar la tarifa incluso cuando Google identifica el inmueble. En Conversaciones, tomar el chat, revisar o corregir la dirección, seleccionar la zona publicada o «Fuera de cobertura» y pulsar «Confirmar y devolver al asistente». Solo puede hacerlo el asesor asignado. La devolución valida la versión y la ventana de respuesta, registra la decisión y encola la respuesta en una transacción. Si se cierra el chat, se abandona la gestión.

Se cotizan los exámenes, subtotal, traslado y total. El paciente puede modificar exámenes, elegir asesor o agendar. Se buscan los dos primeros días con capacidad para la duración conjunta en los próximos 31 días. «Otra fecha» acepta una fecha escrita. La selección de día no reserva la cita. Se conservan las validaciones de horario y confirmación final. Una dirección nueva obliga a revisar la cobertura.

En Agenda, confirmar la zona manualmente después de escribir la dirección, también en visitas grupales. El flujo de integración de cobertura sin validación devuelve requiresReview y no debe interpretarse como falta de cobertura.

Aplicar db/015_maps.sql antes de desplegar. WF-01 transmite la ubicación al orquestador. WF-02, WF-04, WF-06 y WF-07 delegan la lógica geográfica a la API. El simulador calcula precios indicativos, la reserva verifica elegibilidad y disponibilidad.
