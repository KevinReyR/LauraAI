# Agenda y Contactos

## Agenda

La Agenda abre en vista semanal y permite cambiar a día o mes. Muestra citas en sede y visitas a domicilio; los pacientes de una misma visita aparecen agrupados. Las canceladas se ocultan al abrir y se pueden mostrar con un filtro, en gris. Al seleccionar una cita se abre un panel lateral con sus datos y las acciones permitidas por el rol. Los formularios existentes permanecen disponibles en una sección plegable.

La vista obtiene sus datos de `GET /api/agenda/calendar`, con parámetros `from`, `to`, `kind` e `includeCancelled`. El intervalo máximo es de 42 días.

## Contactos

El directorio permite buscar, filtrar por etiquetas automáticas y abrir una ficha con el resumen de interacciones administrativas, cotizaciones, citas y avisos. Desde la ficha se puede ir a la conversación. El historial no muestra el contenido de los mensajes ni los archivos de resultados.

Las etiquetas automáticas se calculan a partir del estado actual y se presentan por separado de las etiquetas manuales:

| Etiqueta | Condición |
| --- | --- |
| Cita próxima | Existe una cita futura confirmada. |
| Solicitud en curso | Existe una gestión administrativa pendiente de las últimas 72 horas. |
| Atención humana | La conversación está asignada a una persona y el asistente está pausado. |
| Resultado por entregar | Hay un aviso de resultado pendiente o fallido. |
| Autorización pendiente | Falta registrar la autorización de WhatsApp. |

Los nuevos endpoints son `GET /api/contact-directory` y `GET /api/contacts/:id/overview`. Conservan los permisos de lectura por rol; las acciones existentes siguen sujetas a sus permisos actuales.

## Verificación

`npm run typecheck`, `npm run build -w @sainsa/web` y `npm run test:v2:local`. Las pruebas de integración incluyen agrupación de visitas, filtros, etiquetas y acceso por rol.

## Despliegue del 15 de diciembre de 2026

El commit `c5a0bf3` se publicó en GitHub. La API se reconstruyó en `/opt/sainsa-v2-prod` y el panel se publicó mediante Netlify Drop. La API pública respondió 200 en `/api/health`; el HTML público sirvió `index-DEfAjt0I.js` e `index-BBCa7jiD.css`. Con una sesión administrativa temporal se verificó que `/api/agenda/calendar` y `/api/contact-directory` respondieron 200 en producción; la sesión se eliminó. La clave SSH temporal también se retiró. No se realizó una prueba de las acciones de cancelación o asignación sobre citas reales.
