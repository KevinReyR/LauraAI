# SAINSA · Sistema de gestión del asistente

<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
Personal de Administración, Recepción, Gerencia y Auxiliares de SAINSA. Recepción y Auxiliares atienden la operación diaria; Administración gestiona el contenido y los usuarios; Gerencia consulta reportes.

## Product Purpose
Centralizar la atención por WhatsApp, las conversaciones, la agenda, los contactos, el contenido del asistente y la preparación de resultados en un portal de gestión para el equipo del laboratorio.

## Operating Context
El asistente usa WhatsApp Business Platform. La agenda del sistema controla cupos separados para citas en sede y domicilios; Google Calendar refleja las reservas. El personal modifica citas desde el portal. Los resultados son PDF que SAINSA carga ya protegidos con contraseña. El laboratorio valida previamente la identidad y registra la autorización del paciente en un formulario físico; el portal registra la verificación.

## Capabilities and Constraints
- Panel React/Vite desplegable en Netlify y API en el VPS, con PostgreSQL y Redis.
- El personal puede tomar una conversación y devolverla al asistente o cerrarla. El asistente se pausa durante la intervención.
- Recepción y Auxiliares pueden abrir y cargar resultados PDF.
- Los servicios, tarifas, sedes y horarios son datos exactos; los documentos publicados alimentan la búsqueda RAG.
- El piloto usa un número exclusivo de pruebas y no debe incorporar datos de pacientes reales. El catálogo ya contiene 18 precios y una sede tomados de la web pública de SAINSA, aún pendientes de validación interna; los registros operativos de prueba son ficticios. La política de conservación sigue pendiente de aprobación de SAINSA.
- Los reportes gerenciales y las exportaciones a Excel están previstos para una segunda etapa.

## Brand Commitments
El nombre mostrado es SAINSA. No hay logotipo ni manual de marca oficial en el repositorio; el monograma del portal es un recurso de interfaz provisional.

## Product Principles
- Mostrar la tarea y su estado antes que detalles técnicos de integración.
- Mantener visibles los permisos y la condición de prueba del piloto.
- Usar lenguaje claro para acciones sensibles, especialmente resultados e intervención humana.
- Conservar patrones de operación conocidos para que el equipo trabaje con rapidez.
