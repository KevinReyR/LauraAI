# Versión inicial del portal y catálogo V2

SAINSA confirmó el 14 de diciembre de 2026 que la información cargada en el portal es real y autorizó cotizar por WhatsApp los precios de los 18 paquetes activos. El portal se presenta como «SAINSA IPS · Portal de gestión» y deja de mostrar rótulos de entorno de prueba.

La migración `db/011_v2_initial_catalog.sql` marca como aprobados únicamente esos 18 paquetes activos vinculados a `v2_packages`. Los servicios `DEMO` inactivos permanecen intactos y no se ofrecen en los selectores del portal. Las citas históricas asociadas a ellos muestran «Servicio retirado», sin alterar el registro original en la base. Los servicios que Administración cree en el panel se guardan como cotizables de inmediato. El buscador V2 incluye servicios activos aunque aún no tengan metadatos de examen o paquete; el domicilio, la preparación clínica y las reglas de agenda mantienen sus validaciones independientes.

Un examen que solo aparece por nombre en un documento publicado no tiene tarifa cargada y sigue remitiéndose a Recepción para conocer el precio. Los documentos de conocimiento se usan únicamente si están publicados y vigentes; las preparaciones requieren aprobación clínica. Este cambio no habilita por sí mismo la entrega de resultados ni modifica los controles de recordatorios.

Verificar tras el despliegue: 18 paquetes aprobados en `/integration/v2/catalog/packages`, búsqueda de un paquete con `priceApproved=true`, cotización del mismo paquete por el orquestador, ausencia de `DEMO` en la búsqueda y salud de API y panel. El historial de validación con datos ficticios se conserva en la documentación anterior como registro de pruebas.
