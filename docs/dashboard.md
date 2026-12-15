# Inicio: tablero de gestión

El panel abre en **Inicio** para Administración, Recepción, Gerencia y Auxiliares. Usa los últimos siete días en hora de Bogotá; el selector permite ver treinta días. Todos los valores provienen de PostgreSQL mediante `GET /api/dashboard?days=7|30`, que exige sesión del personal. La API entrega únicamente los nombres, servicios, modalidades y horarios de las próximas veinte citas; no incluye teléfonos, correos, direcciones ni resultados. «Ver todas» expande esa lista de solo lectura dentro de Inicio, incluso para Gerencia.

| Indicador | Definición |
| --- | --- |
| Conversaciones | Conversaciones distintas con al menos un mensaje entrante durante el período. |
| Pacientes nuevos | Contactos creados durante el período. |
| Citas agendadas | Citas actualmente confirmadas creadas durante el período. Una cita posteriormente cancelada deja de contarse. |
| Tasa de conversión | Contactos con conversación entrante y cita confirmada creada en el período, divididos por los contactos que escribieron en él. |
| Atención automatizada y humana | Distribución del modo actual de las conversaciones abiertas que recibieron mensajes en el período. Es una foto del estado actual, no el historial de minutos atendidos por cada parte. |
| Tiempo de respuesta | Mediana desde un mensaje entrante hasta el primer texto saliente enviado antes del siguiente mensaje entrante, con un máximo de 24 horas. Si no hay parejas válidas, aparece «—». |
| Citas por sincronizar | Citas confirmadas creadas en el período cuyo estado de Google Calendar aún es `pending`. |
| Conversaciones por día | Conversaciones distintas con mensajes entrantes en cada fecha de Bogotá. Una conversación puede aparecer en más de un día. |
| Exámenes más consultados | Exámenes reconocidos explícitamente en un mensaje entrante procesado por V2. Cada pareja mensaje-examen cuenta una vez; no se cuentan paquetes ni exámenes conservados solo en la memoria. El registro comienza con el despliegue de la migración 013 y no reconstruye consultas históricas. |

Los porcentajes sin denominador se muestran como «—» y los gráficos sin datos tienen un estado vacío. El endpoint admite únicamente 7 o 30 días. La tabla de próximas citas no cambia las autorizaciones de edición de Agenda.

## Publicación

Aplicar `db/013_v2_dashboard.sql` antes de actualizar la API. El script `npm run migrate` incluye la migración, y la suite `npm run test:v2:local` la instala en bases desechables. Desplegar la API antes del panel para que Inicio pueda cargar. Verificar las respuestas de 7 y 30 días, los cuatro roles, la visualización móvil y los estados vacíos. La primera semana de «Exámenes más consultados» puede mostrar pocas consultas porque el registro no es retroactivo.

## Despliegue del 15 de diciembre de 2026

La migración 013 se aplicó en producción después de guardar un respaldo de PostgreSQL en `/opt/sainsa-v2-backups/20261215-dashboard-pre-migration.dump`. La API se reconstruyó y el panel se publicó en Netlify. El HTML público sirvió `index-CN12GnO5.js` y `index-CxrN-lDU.css` con HTTP 200. Una consulta autenticada temporal a la API de producción respondió 200 para siete y treinta días, devolvió 7 y 30 puntos diarios respectivamente y omitió teléfonos y correos de la lista de citas; la sesión temporal se eliminó. En ese momento se observaron una conversación, una cita y cero exámenes consultados en ambos períodos. La suite local V2 y el build de API y panel pasaron.
