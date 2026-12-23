# Evaluación histórica de direcciones de SAINSA

La implementación actual se describe en [Cobertura](cobertura.md). Este informe documenta las pruebas anteriores.

**Decisión de despliegue**. La rama de evaluación queda fuera de producción. Geoapify no resolvió ningún inmueble elegible en la muestra. La validación textual de Google por sí sola no resuelve la tarifa. Los 12 casos requerirían un punto independiente para cotizar.

## Protección de Cobertura

Se generó un archivo pg_dump de coverage_maps con acceso restringido en el VPS. Se restauraron esquema previo y datos en una base temporal y se compararon revisiones, publicación y contenido. Las siete versiones coincidieron antes y después de las pruebas. La revisión 7 tiene cinco zonas publicadas. No se editaron mapas ni tarifas.

Se recorrió una cuadrícula de 39 por 39 dentro de cada rectángulo envolvente. Para los puntos estrictamente interiores se compararon el identificador y precio devueltos con la tarifa configurada del polígono. Los cinco grupos de 923, 1092, 594, 930 y 1004 puntos coincidieron. El punto exterior no obtuvo tarifa. La prueba local de borde compartido conserva la regla de menor tarifa. Esto verifica el cálculo, no la localización de un inmueble.

## Muestra de direcciones

Se agregó Santander y se acotó la búsqueda a Colombia. Son entradas de evaluación, sin datos de pacientes. Los niveles de Google son clasificaciones del proveedor. No se verificó la distancia al inmueble con coordenadas de referencia independientes.

| Entrada | Google | Google ms | Geoapify ms |
|---|---|---:|---:|
| Cra 27 #9-81, Bucaramanga | Interpolada | 327 | 708 |
| Calle 36 #10-30, Bucaramanga | Inmueble | 209 | 1176 |
| Carrera 32 #33-33, Bucaramanga | Inmueble | 187 | 1345 |
| Calle 5 #8-25, Floridablanca | Inmueble | 205 | 1194 |
| Carrera 27 #29-145, Floridablanca | Inmueble | 129 | 1281 |
| Carrera 26 #30-01, Floridablanca | Interpolada | 199 | 1224 |
| Carrera 25 #30-32, Girón | Inmueble | 230 | 1344 |
| Calle 33 #25-36, Girón | Inmueble | 211 | 1508 |
| Carrera 26 #32-33, Girón | Inmueble | 184 | 1332 |
| Carrera 7 #9-43, Piedecuesta | Inmueble | 206 | 1319 |
| Carrera 5 #5-59, Piedecuesta | Inmueble | 193 | 1361 |
| Carrera 15 #3AN-40, Piedecuesta | Centro geométrico parcial | 176 | 1228 |

La media de la primera ronda fue 205 ms para Google y 1252 ms para Geoapify. Son muestras puntuales. El código compilado de Google se ejecutó también en el contenedor de validación con las mismas 12 entradas y reprodujo los tres estados. El filtro real de Geoapify exigió un único edificio con confianza mínima de 0,85. Ningún caso lo superó. No se redujo ese umbral.

Se realizaron 25 consultas a Google contando la comprobación inicial y la repetición aislada. El [tarifario de Google](https://developers.google.com/maps/billing-and-pricing/pricing) indica 10.000 eventos mensuales gratuitos y USD 5 por mil en el primer tramo de pago. Las 25 consultas equivaldrían a USD 0,125 en ese tramo. El cobro real depende del uso acumulado. No se consultó la facturación ni el saldo de Geoapify.

## Funcionamiento y validaciones

La clave GOOGLE_GEOCODING_KEY es opcional y exclusiva de la API. El verificador extrae calle, número y municipio de las cuatro ciudades antes de consultar a Google. La vista de verificación se separa del mapa y no transfiere datos al simulador. Las [condiciones generales](https://cloud.google.com/maps-platform/terms) mencionan Places en el ejemplo de análisis de polígonos. No se asumió que eso resolviera el alcance de [Geocoding](https://cloud.google.com/maps-platform/terms/maps-service-terms). No se pasan coordenadas de Google a la función de cobertura.

En WhatsApp una dirección aproximada requiere confirmación. Geoapify consulta la dirección escrita original de forma independiente. Ante una calle sin inmueble o sin punto fiable se solicita ubicación. Si el paciente no puede compartirla, Recepción recibe el chat en pausa. El botón para enviar ubicación muestra instrucciones. La ubicación se comparte manualmente.

Se probaron localmente respuestas simuladas, cambio de domicilio, botón repetido, respaldo por fallo, ubicación de WhatsApp, cálculo y traslado. La comprobación en Chrome utilizó datos simulados. Las pruebas de los 14 flujos fueron locales. No se realizó un intercambio completo con WhatsApp real. No hubo despliegue ni conmutación de producción.

## Antes de activar

1. Validar distancias con referencias independientes y lograr cotizaciones correctas en direcciones reales sin depender siempre del GPS. Resolver la compatibilidad contractual antes de considerar el uso de coordenadas de Google en polígonos o probar otro proveedor autorizado.
2. Ejecutar el flujo completo en un canal aislado, comprobar cargos, límites, borradores, cambios de dirección, respuestas repetidas y recepción humana.
3. Ensayar el retorno a la imagen y panel anteriores, verificar los controles de Cobertura y aprobar el despliegue solo si pasan. Desactivar la clave por sí sola no revierte la lógica de conversación.
