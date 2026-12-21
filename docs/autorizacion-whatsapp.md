# Autorización de comunicaciones asistenciales

Versión 2026-12-v1 aprobada por el solicitante el 21 de diciembre de 2026, sin dictamen jurídico independiente. [Política](https://sensational-cat-5f1164.netlify.app/privacidad.html). El buzón designado no se creó ni se verificó por instrucción expresa. Recepción recibe solicitudes en sede y por WhatsApp.

## Texto para aprobación

> ¿Autorizas a SALUD INTEGRAL SANTANDER IPS S.A.S. a usar tu nombre, celular y datos sensibles de salud para enviarte por WhatsApp confirmaciones, cambios, cancelaciones, recordatorios, preparaciones, avisos y resultados en PDF protegido de tus citas pendientes y futuras?
>
> Es voluntario. Puedes negarte o no responder sin afectar tu atención. Puedes consultar, corregir o solicitar la eliminación de tus datos y pedir la revocación por este chat o en nuestra sede.
>
> Lee la política antes de decidir: [Política de tratamiento](../apps/web/public/privacidad.html)

**Autorizo** · **No Autorizo**

La URL HTTPS definitiva se incorpora al enviar. El texto y la versión se mantienen en [consent.ts](../apps/api/src/consent.ts). Cambiar la versión al modificar el texto aprobado. El historial conserva la pregunta enviada, la referencia al mensaje de respuesta, canal, fecha, destinatario y operador cuando corresponda.

## Operación

- El agendamiento por WhatsApp genera en la misma transacción la confirmación y, si corresponde, una autorización pendiente. El despachador WF-11 libera los botones solo tras registrar el identificador de envío de la confirmación. Esto no garantiza lectura o entrega al teléfono. Una reserva manual desde el panel no inicia un chat.
- WF-01 conserva el identificador interactivo. La API valida paciente, número, versión y solicitud vigente antes de aplicar la decisión. Escribir «Autorizo» como texto libre no concede permiso. No se envían los botones a clasificación por IA.
- Un formulario anterior conserva su historial. En la siguiente reserva se pide el permiso digital. Una negativa o el silencio bloquean los envíos hasta una aceptación posterior. Los recordatorios solo se generan dentro de las ventanas existentes de 24 y 2 horas. No hay recuperación retroactiva.
- En Contactos se consulta la decisión y se registra el formulario físico firmado con fecha y decisión individual. El auxiliar requiere un domicilio para esa fecha y, si es compartido, tenerlo asignado. Recepción identifica manualmente a menores y representados con «Solicitar validación de representante» y confirma la representación antes de registrar una decisión. El sistema no deduce edad o parentesco. El formulario firmado se conserva en papel.
- «Revocar autorización» suspende envíos y transfiere la conversación a una persona. Recepción o Administración registra la revocación en Contactos y devuelve el chat al asistente mediante la bandeja. Una nueva cita no reactiva el permiso. Solo «Activar comunicaciones» inicia una nueva solicitud, que requiere aceptación. Revisar también las solicitudes recibidas por otros canales y las frases libres que no reconoce el asistente.
- Al cambiar de celular, verificar por separado la identidad y el correo. Una vez devuelto el chat al asistente, pedir al paciente que escriba desde su nuevo número. El primer mensaje solicita autorización sin iniciar otra gestión. Un número ya registrado como otro contacto requiere conciliación manual. Una revocación anterior sigue teniendo prioridad.
- El permiso no activa servicios deshabilitados. Los PDF requieren identidad validada, datos de contacto, aviso vigente y respuesta del paciente. Al suspender se invalidan avisos en curso. Para retomarlos, revisar el caso y crear un aviso nuevo. No es posible retirar mensajes ya aceptados por Meta.

## Validación y puesta en marcha

1. No hay fecha fija de borrado administrativo. La conservación está limitada por finalidad y deberes legales. Ante «Quiero eliminar mis datos» se suspenden los mensajes, se registra la solicitud y se entrega el chat a Recepción. El equipo debe verificar identidad, decidir qué registros se pueden eliminar, ejecutar y documentar la supresión que corresponda y contestar al titular. Una revocación por sí sola no elimina expedientes. El mínimo de conservación de la historia clínica es de 15 años desde la última atención, sujeto a las excepciones legales. La depuración por fin de finalidad se revisa manualmente.
2. En un entorno aislado, respaldar la base, aplicar [016_consent.sql](../db/016_consent.sql) antes de iniciar la API actualizada y desplegar el panel de validación. Configurar SAINSA_CONSENT_POLICY_URL con la dirección HTTPS del panel terminada en /privacidad.html y SAINSA_CONSENT_ENABLED=true únicamente en ese entorno. Comprobar la página sin sesión. Los flujos existentes de Meta y n8n se reutilizan sin cambiar credenciales.
3. Verificar con WhatsApp y ambos calendarios aislados el orden de mensajes, entrega real y respuesta, nueva reserva tras rechazo, silencio, domicilio compartido, retención del permiso entre citas, solicitud de revocación con un aviso ya programado y cambio de número. Verificar pausa humana y resultado protegido con documentos sintéticos. No utilizar datos reales durante estas pruebas.
4. Revisar en Recepción los registros heredados y los mensajes en cola. Para detener nuevas solicitudes digitales, desactivar SAINSA_CONSENT_ENABLED. Para detener envíos de recordatorios o resultados usar también sus interruptores respectivos. No eliminar el historial ni restaurar una API que ignore las revocaciones.

## Evidencia local

- npm run test:v2:local pasó en bases PostgreSQL temporales. Se comprobó la dependencia de la confirmación, botones ajenos y duplicados, rechazo, aceptación, bloqueo de recordatorio ya en cola incluso tras reactivar, cambio de número, permisos por rol, validación de representante e independencia de pacientes en una visita.
- npm run n8n:v2:build pasó para las dos etapas y los 14 flujos. Ejecutar la secuencia completa, ya que la prueba de etapa 1 utiliza un despachador intermedio sustituido en la etapa 2.
- npm run build pasó para API y web. Vite advirtió del tamaño del paquete principal. La página estática se incluyó en la compilación.
- Pendientes la prueba conversacional real con un paciente de prueba, la revisión visual con personal y la revisión periódica de conservación. No se comprobó el buzón ni se configuró DNS.
