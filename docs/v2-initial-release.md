# Versión inicial del portal y catálogo V2

SAINSA confirmó el 14 de diciembre de 2026 que la información cargada en el portal es real y autorizó cotizar por WhatsApp los precios de los 18 paquetes activos. El portal se presenta como «SAINSA IPS · Portal de gestión» y deja de mostrar rótulos de entorno de prueba.

La migración `db/011_v2_initial_catalog.sql` marca como aprobados únicamente esos 18 paquetes activos vinculados a `v2_packages`. Los servicios `DEMO` inactivos permanecen intactos y no se ofrecen en los selectores del portal. Las citas históricas asociadas a ellos muestran «Servicio retirado», sin alterar el registro original en la base. Los servicios que Administración cree en el panel se guardan como cotizables de inmediato. El buscador V2 incluye servicios activos aunque aún no tengan metadatos de examen o paquete; el domicilio, la preparación clínica y las reglas de agenda mantienen sus validaciones independientes.

Un examen que solo aparece por nombre en un documento publicado no tiene tarifa cargada y sigue remitiéndose a Recepción para conocer el precio. Los documentos de conocimiento se usan únicamente si están publicados y vigentes; las preparaciones requieren aprobación clínica. Este cambio no habilita por sí mismo la entrega de resultados ni modifica los controles de recordatorios.

## Despliegue y verificación

El 14 de diciembre de 2026 se aplicó la migración en el entorno aislado y en producción: actualizó exactamente 18 paquetes activos. En el entorno aislado se verificó que la búsqueda de SALUD RENAL devuelve su precio aprobado, que el orquestador responde «Precio del paquete: $ 50.000» y que los servicios `DEMO` inactivos no aparecen. La API de producción respondió HTTP 200 en salud después de reconstruirla con el último código. El portal se publicó en [Netlify](https://sensational-cat-5f1164.netlify.app/) y respondió HTTP 200 con el título «SAINSA IPS · Portal de gestión» y el bundle `index-CgyAReOS.js`.

Las pruebas locales `npm run typecheck`, `npm run build` y `npm run test:v2:local` pasaron. No se envió una conversación real por WhatsApp en esta verificación; la cotización se probó mediante el orquestador en el entorno aislado. El historial de validación con datos ficticios se conserva en la documentación anterior como registro de pruebas.
