# Sistema visual del portal SAINSA

## Dirección
Una consola clínica clara y serena: superficies blancas sobre un fondo azul grisáceo, navegación lateral estable y azul para acciones primarias. Los estados del asistente, la intervención humana y los avisos usan color semántico discreto. El inicio de sesión presenta la misión del portal; dentro de la aplicación, la interfaz cede espacio al trabajo.

## Tokens
- Texto principal: `#19334b`; texto secundario: `#53697b`.
- Fondo: `#f4f7fa`; panel: `#ffffff`; borde: `#dce5ed`.
- Acción primaria: `#245ba8`; selección: `#eaf2fd`.
- Estado positivo: `#12837e` y `#e6f5f1`; intervención humana: ámbar suave.
- Radio de panel: `14px`; radio de control: `8px`.
- Tipografía: DM Sans con respaldo Segoe UI y sans-serif.

## Composición
El portal utiliza una barra lateral de 248 px con grupos de operación y administración. Cada vista abre con título, descripción breve y contenido en paneles. Las tablas conservan lectura horizontal en pantallas pequeñas. En móvil la navegación se abre sobre un fondo atenuado; la bandeja de conversaciones muestra primero la lista y luego el hilo seleccionado, con una acción visible para volver.

## Interacción
Los cambios frecuentes son inmediatos. Los botones y la navegación reciben transiciones de color de 160 ms y un desplazamiento de 1 px al pulsar; no se anima el contenido clínico ni el historial de mensajes. `prefers-reduced-motion` elimina estas transiciones. Los controles conservan foco visible y las acciones muestran estados de carga, éxito o error según su operación.
