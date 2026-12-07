# SAINSA: asistente y sistema de gestión

Piloto con WhatsApp Business Platform, n8n, PostgreSQL, Redis, panel React/Vite en Netlify y API Fastify en el VPS. El alcance aprobado está en el [plan de SAINSA](https://chatgpt.com/space/page_637b3daee8d4819186da350140b9c7b6).

## Estado

La API y el panel compilan. Las pruebas locales cubren cupos separados, reserva simultánea, códigos de reserva por WhatsApp, permisos de PDF, entrega limitada al aviso, pausa humana y deduplicación de recordatorios. El [estado de implementación](docs/implementation-status.md) indica qué integraciones del VPS siguen pendientes de verificar. Los [tres flujos de n8n](docs/n8n-flows.md) están generados e importados como borradores sin publicar en el servidor.

## Desarrollo local

Requiere Node.js 22, PostgreSQL y Redis. No use datos de pacientes en este entorno.

1. Ejecute `npm ci` en la raíz.
2. Copie `apps/api/.env.example` a `apps/api/.env` y cambie todos los secretos. Cree una base PostgreSQL exclusiva para el piloto.
3. Ejecute `npm run migrate` para crear tablas y el primer usuario de Administración. Después, retire `BOOTSTRAP_ADMIN_PASSWORD` del entorno para evitar reutilizarlo.
4. Si quiere datos ficticios, ejecute `psql -d <base> -f db/seed_test.sql`.
5. Ejecute `npm run dev:api` y `npm run dev:web` en terminales distintas. Abra `http://localhost:5173`.

La API local utiliza `DATABASE_URL`, `REDIS_URL`, `WEB_ORIGIN`, `WORKFLOW_SECRET`, `HOST`, `PORT` y `DATA_DIR`. El panel utiliza `VITE_API_BASE`; solo debe contener la URL pública de la API, nunca credenciales. En desarrollo, `/api` se redirige a `http://localhost:3000` mediante Vite.

## Despliegue previsto

- **Netlify:** `netlify.toml` compila `apps/web` y publica `apps/web/dist`. Configure `VITE_API_BASE` con la URL HTTPS de la API, terminada en `/api`.
- **VPS:** despliegue la API tras un proxy HTTPS. La API escucha en `127.0.0.1:3000` de forma predeterminada, por lo que PostgreSQL, Redis y los PDF no necesitan exposición pública. Configure `WEB_ORIGIN` con el origen exacto del panel.
- **PostgreSQL:** `db/001_core.sql` contiene el esquema principal. Verifique la instalación de `pgvector` antes de aplicar `db/002_pgvector.sql`. El tamaño del vector debe corresponder al modelo de embeddings elegido.
- **n8n:** los tres flujos nuevos están importados como borradores según [el contrato](docs/n8n-flows.md). El disparador muestra seleccionada la credencial OAuth de pruebas para **recibir** WhatsApp. Verifique `OpenAi account` para IA. El nodo de **envío** de WhatsApp requiere además una credencial API key; compruebe si ya existe. Mantenga sin cambios `Dental Appointments`. Los flujos llaman a la API con `X-Workflow-Secret`; el panel usa autenticación de personal. Las plantillas de WhatsApp y Google Calendar deben verificarse antes de activar mensajes salientes.

## Seguridad del piloto

Solo Recepción y Auxiliares pueden cargar y abrir PDF. La interfaz exige que SAINSA confirme que el archivo ya tiene contraseña; la API valida formato y tamaño, pero **todavía no verifica criptográficamente que el PDF esté cifrado**. El archivo se almacena fuera del panel web. Para el paso a pacientes reales se requieren la política de conservación, contenido aprobado, validación del tratamiento de datos y pruebas con PDF protegidos reales anonimizados.

## Verificación local

- `npm run typecheck`
- `npm run build`
- `npm run n8n:build` para generar y validar los JSON de n8n
- Con una base local de prueba, esquema aplicado y variables de entorno configuradas: `./node_modules/.bin/tsx tests/api-smoke.ts`. Esta prueba inserta datos y archivos ficticios; nunca ejecutarla contra la base de pacientes.

