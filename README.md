# SAINSA: asistente y sistema de gestión

El menú **Inicio** presenta indicadores y gráficas operativas de 7 o 30 días, próximas citas y exámenes consultados. Las definiciones y el alcance del registro están en [la guía del tablero](docs/dashboard.md).

La [guía de Agenda y Contactos](docs/agenda-contactos.md) describe el calendario, las etiquetas automáticas y el resumen de interacciones.

**V2 en producción técnica (14 de diciembre de 2026):** la API, las migraciones y el panel Netlify V2 están desplegados; 13 de los 14 flujos V2 están publicados en n8n. Los tres flujos SAINSA V1 están inactivos. Los recordatorios de cita a 24 y 2 horas están habilitados con la plantilla aprobada por SAINSA; la preparación y la entrega de resultados V2 siguen apagadas. La selección de hora ofrece tres botones y una opción para ver dos horarios más. Meta aceptó un mensaje de botones en el entorno aislado; queda por verificar la entrega de un recordatorio a una cita elegible y una reserva real completa por WhatsApp. Consulte el [corte de producción](docs/v2-production-cutover.md), el [estado de la etapa 2](docs/v2-stage-2-progress.md), la [matriz de 42 escenarios](docs/v2-acceptance-matrix.md) y el [manual de operación](docs/v2-stage-2-operations.md). Los apartados históricos de V1 describen la versión anterior.

Piloto con WhatsApp Business Platform, n8n, PostgreSQL, Redis, panel React/Vite en Netlify y API Fastify en el VPS. El alcance aprobado está en el [plan de SAINSA](https://chatgpt.com/space/page_637b3daee8d4819186da350140b9c7b6).

## Estado

**Histórico V1 (10 de diciembre de 2026):** el portal y la API estaban desplegados y los tres [flujos de n8n](docs/n8n-flows.md) figuraban publicados. Las dos agendas de prueba de Google Calendar habían pasado pruebas de sincronización. El inventario original está en [el estado del piloto](docs/implementation-status.md) y en [la web de SAINSA](docs/sainsaips-inventario-web-2026-12-10.md). El estado vigente está en el [corte V2](docs/v2-production-cutover.md).

Antes de regenerar o importar flujos, compare los JSON del repositorio con la versión publicada en n8n. El [estado del proyecto](docs/implementation-status.md) registra las verificaciones y diferencias observadas.

## Desarrollo local

Requiere Node.js 22, PostgreSQL y Redis. No use datos de pacientes en este entorno.

1. Ejecute `npm ci` en la raíz.
2. Copie `apps/api/.env.example` a `apps/api/.env` y cambie todos los secretos. Cree una base PostgreSQL exclusiva para el piloto.
3. Ejecute `npm run migrate` para crear tablas y el primer usuario de Administración. Después, retire `BOOTSTRAP_ADMIN_PASSWORD` del entorno para evitar reutilizarlo.
4. Si quiere datos ficticios, ejecute `psql -d <base> -f db/seed_test.sql`.
5. Ejecute `npm run dev:api` y `npm run dev:web` en terminales distintas. Abra `http://localhost:5173`.

La API local utiliza `DATABASE_URL`, `REDIS_URL`, `WEB_ORIGIN`, `WORKFLOW_SECRET`, `HOST`, `PORT` y `DATA_DIR`. El panel utiliza `VITE_API_BASE`; solo debe contener la URL pública de la API, nunca credenciales. En desarrollo, `/api` se redirige a `http://localhost:3000` mediante Vite.

## Despliegue y desarrollo

- **Netlify:** `netlify.toml` compila `apps/web` y publica `apps/web/dist` en `https://sensational-cat-5f1164.netlify.app/`. `VITE_API_BASE` apunta a la API HTTPS del VPS.
- **VPS:** la API está detrás de Traefik en `https://api.srv1298580.hstgr.cloud`; PostgreSQL, Redis y los PDF permanecen dentro de la pila aislada. `WEB_ORIGIN` debe coincidir con el origen del portal. Consulte [el despliegue](docs/vps-deployment.md).
- **PostgreSQL:** `db/001_core.sql` define el esquema; `db/002_pgvector.sql` define el índice vectorial. En el VPS se verificaron `pgvector` y los fragmentos RAG.
- **n8n:** 13 flujos V2 están publicados con calendarios separados para sede y domicilio; WF-09 sigue inactivo. Los tres flujos SAINSA V1 están inactivos. Véase [el corte V2](docs/v2-production-cutover.md). `Dental Appointments` permanece sin cambios.

## Seguridad del piloto

Solo Recepción y Auxiliares pueden cargar y abrir PDF. La interfaz exige que SAINSA confirme que el archivo ya tiene contraseña; la API valida formato y tamaño, pero **todavía no verifica criptográficamente que el PDF esté cifrado**. El archivo se almacena fuera del panel web. Para el paso a pacientes reales se requieren la política de conservación, contenido aprobado, validación del tratamiento de datos y pruebas con PDF protegidos reales anonimizados.

## Verificación local

- `npm run typecheck`
- `npm run build`
- `npm run n8n:build` para generar y validar los JSON de n8n
- Con una base local de prueba, esquema aplicado y variables de entorno configuradas: `./node_modules/.bin/tsx tests/api-smoke.ts`. Esta prueba inserta datos y archivos ficticios; nunca ejecutarla contra la base de pacientes.

