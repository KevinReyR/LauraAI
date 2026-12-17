import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { mkdir } from 'node:fs/promises';
import { config } from './config.js';
import { db, redis } from './db.js';
import { ApiError } from './security.js';
import { authRoutes } from './routes/auth.js';
import { contactRoutes } from './routes/contacts.js';
import { conversationRoutes } from './routes/conversations.js';
import { contentRoutes } from './routes/content.js';
import { appointmentRoutes } from './routes/appointments.js';
import { resultRoutes } from './routes/results.js';
import { integrationRoutes } from './routes/integration.js';
import { v2Routes } from './routes/v2.js';
import { v2CommercialRoutes } from './routes/v2-commercial.js';
import { v2StateRoutes } from './routes/v2-state.js';
import { v2KnowledgeRoutes } from './routes/v2-knowledge.js';
import { v2OrchestratorRoutes } from './routes/v2-orchestrator.js';
import { v2BookingRoutes } from './routes/v2-bookings.js';
import { v2ResultRoutes } from './routes/v2-results.js';
import { v2CalendarRoutes } from './routes/v2-calendar.js';
import { v2ReminderRoutes } from './routes/v2-reminders.js';
import { v2OperationsRoutes } from './routes/v2-operations.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { mapRoutes } from './routes/maps.js';
import { workspaceRoutes } from './routes/workspace.js';

const app = Fastify({ logger: true, bodyLimit: 1024 * 1024, trustProxy: true });
await app.register(cors, {
  origin: config.webOrigin,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Workflow-Secret'],
  methods: ['GET','POST','PUT','PATCH','DELETE']
});
await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

app.setErrorHandler((error, request, reply) => {
  const known = error as Error & { statusCode?: number };
  const code = error instanceof ApiError ? error.statusCode : known.statusCode || 500;
  if (code >= 500) request.log.error(error);
  reply.code(code).send({ error: code >= 500 ? 'Error interno' : known.message });
});

app.get('/api/health', async () => {
  await db.query('SELECT 1');
  await redis.ping();
  return { ok: true };
});

await app.register(mapRoutes,{prefix:'/api'});
await app.register(authRoutes, { prefix: '/api' });
await app.register(contactRoutes, { prefix: '/api' });
await app.register(conversationRoutes, { prefix: '/api' });
await app.register(contentRoutes, { prefix: '/api' });
await app.register(appointmentRoutes, { prefix: '/api' });
await app.register(resultRoutes, { prefix: '/api' });
await app.register(integrationRoutes, { prefix: '/api' });
await app.register(v2Routes, { prefix: '/api' });
await app.register(v2CommercialRoutes, { prefix: '/api' });
await app.register(v2StateRoutes, { prefix: '/api' });
await app.register(v2KnowledgeRoutes, { prefix: '/api' });
await app.register(v2OrchestratorRoutes, { prefix: '/api' });
await app.register(v2BookingRoutes, { prefix: '/api' });
await app.register(v2ResultRoutes, { prefix: '/api' });
await app.register(v2CalendarRoutes, { prefix: '/api' });
await app.register(v2ReminderRoutes, { prefix: '/api' });
await app.register(v2OperationsRoutes, { prefix: '/api' });
await app.register(dashboardRoutes, { prefix: '/api' });
await app.register(workspaceRoutes, { prefix: '/api' });

await mkdir(config.dataDir, { recursive: true });
await redis.connect();
await app.listen({ host: config.host, port: config.port });

for (const signal of ['SIGINT','SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await db.end();
    redis.disconnect();
    process.exit(0);
  });
}

