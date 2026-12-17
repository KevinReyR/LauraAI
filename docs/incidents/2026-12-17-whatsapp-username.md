# Incidente de entrada de WhatsApp con identificador de usuario

Fecha: 17 de diciembre de 2026. Entorno: V2 de producción.

## Síntoma y causa

Dos mensajes entraron al trigger de n8n, pero el nodo `Normalize Individual Events` produjo cero eventos. Meta identificó al remitente mediante `from_user_id` y omitió `from` y `wa_id`. El normalizador anterior solo aceptaba el número telefónico. La ejecución aparecía como exitosa aunque no se hubiera guardado ningún mensaje.

## Corrección

- WF-01 acepta `from_user_id` y conserva el identificador de usuario separado del celular. La API y PostgreSQL permiten contactos sin celular cuando WhatsApp proporciona ese identificador; la bandeja los muestra sin inventar un número.
- WF-11 envía mensajes de texto y botones con el campo `recipient` cuando el destinatario es un identificador de usuario. Los destinatarios con celular siguen usando `to`. La credencial de salida sigue siendo `WhatsApp account`.
- Los estados de entrega solo avanzan de `sent` a `delivered` y `read`; los webhooks fuera de orden ya no rebajan el estado.

## Validación y recuperación

- Pasaron la compilación de API y web, la validación de los 14 flujos, y las pruebas de integración V2, incluidas entrada sin celular, deduplicación y estado de entrega fuera de orden.
- Antes de migrar PostgreSQL se guardó un respaldo en el VPS. La migración 014 se aplicó a producción.
- Se recuperaron de las ejecuciones de n8n los dos mensajes omitidos y se ingresaron a la API con sus identificadores originales. Ambos quedaron procesados una sola vez.
- El primer intento de respuesta y el primer reintento del segundo mensaje obtuvieron un ID de Meta, pero Meta informó `131026 Message undeliverable`, porque se utilizó `to`. Esos intentos fallidos permanecen en el historial para auditoría.
- Tras cambiar a `recipient`, la respuesta sobre el precio de la prueba de embarazo recibió un ID de Meta con el identificador de usuario y el webhook `delivered`. El estado de la base se corrigió tras la actualización fuera de orden previa al último despliegue.

## Seguimiento

Comprobar con el siguiente mensaje de un contacto que use nombre de usuario que WF-01 guarda el texto, WF-02 genera una respuesta y Meta confirma `delivered` o `read`. Vigilar los eventos `failed` de WhatsApp, que pueden aparecer después de una respuesta HTTP exitosa de Meta.
