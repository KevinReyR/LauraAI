# Cobertura por polígonos
Administración abre Cobertura y añade tarifas en pesos enteros. Selecciona una tarifa, dibuja cada polígono y cierra el contorno sobre el primer vértice. Un clic en la zona permite editar vértices y cambiar la tarifa. Guardar borrador conserva la versión sin modificar precios públicos. Restaurar carga una copia editable. Publicar reemplaza la cobertura por barrios para nuevas consultas. Las versiones anteriores conservan sus importes.

El simulador acepta dirección y municipio, coordenadas o clic. La búsqueda por dirección se inicia tras una pausa de escritura o con Calcular tarifa. El servidor consulta Google Geocoding con la nomenclatura y el municipio y cruza la coordenada con los polígonos propios. GOOGLE_GEOCODING_KEY se configura en deploy/.env. El resultado muestra tarifa publicada, comparación de borrador para Administración y enlace a Google Maps. El editor de OpenStreetMap y Leaflet se mantiene separado y no recibe el punto de Google.

Para cotizar automáticamente se requiere una sola coincidencia ROOFTOP de inmueble sin coincidencia parcial, con municipio y número coincidentes. Los municipios admitidos son Bucaramanga, Floridablanca, Girón y Piedecuesta. Fuera de zona se ofrece sede o asesor. No se registra la coordenada de Google en la conversación.

## Atención por WhatsApp

El asistente solicita dirección y municipio, nunca GPS. Ante un inmueble aproximado solicita confirmación con dos botones. Si falta el inmueble permite una corrección. Ante indisponibilidad técnica reintenta una vez sin consumir la corrección. El punto que el paciente comparte espontáneamente se sigue aceptando.

Recepción verifica casos aproximados, correcciones fallidas o indisponibilidad técnica. Una dirección exacta dentro de la zona recibe directamente la cotización. En Conversaciones, tomar el chat, revisar o corregir la dirección, seleccionar la zona publicada o «Fuera de cobertura» y pulsar «Confirmar y devolver al asistente». Solo puede hacerlo el asesor asignado. La devolución valida la versión y la ventana de respuesta, registra la decisión y encola la respuesta en una transacción. Si se cierra el chat, se abandona la gestión.

Se cotizan los exámenes, subtotal, traslado y total. Cuando un examen carece de habilitación domiciliaria, el sistema muestra el desplazamiento y el total estimado con las opciones Agendar en sede y Consultar toma. La reserva a domicilio sigue requiriendo habilitación explícita de todos los exámenes. El paciente puede modificar exámenes, elegir asesor o agendar. Se buscan los dos primeros días con capacidad para la duración conjunta en los próximos 31 días. «Otra fecha» acepta una fecha escrita. La selección de día no reserva la cita. Se conservan las validaciones de horario y confirmación final. Una dirección nueva obliga a revisar la cobertura.

En Agenda, confirmar la zona manualmente después de escribir la dirección, también en visitas grupales. El flujo de integración de cobertura sin validación devuelve requiresReview y no debe interpretarse como falta de cobertura.

Aplicar db/015_maps.sql antes de desplegar. WF-01 transmite la ubicación al orquestador. WF-02, WF-04, WF-06 y WF-07 delegan la lógica geográfica a la API. El simulador calcula precios indicativos, la reserva verifica elegibilidad y disponibilidad.
