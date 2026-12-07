import type { FastifyPluginAsync } from 'fastify';
import { db, audit } from '../db.js';
import { ApiError, checkLoginRate, createSession, hashPassword, requireStaff, sha256, text, verifyPassword } from '../security.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/auth/login', async (request) => {
    await checkLoginRate(request.ip);
    const body = request.body as Record<string, unknown>;
    const email = text(body.email, 254).toLowerCase();
    const password = text(body.password, 1024);
    const found = await db.query<{
      id: string; email: string; display_name: string; role: string; password_hash: string
    }>('SELECT id,email,display_name,role,password_hash FROM staff_users WHERE email=$1 AND active=true', [email]);
    const user = found.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new ApiError(401, 'Credenciales inválidas');
    }
    const token = await createSession(user.id);
    await audit(user.id, 'login', 'staff_user', user.id);
    return { token, user: { id: user.id, email: user.email, display_name: user.display_name, role: user.role } };
  });

  app.get('/auth/me', async (request) => ({ user: await requireStaff(request) }));

  app.post('/auth/logout', async (request) => {
    const user = await requireStaff(request);
    const token = request.headers.authorization!.slice(7);
    await db.query('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]);
    await audit(user.id, 'logout', 'staff_user', user.id);
    return { ok: true };
  });

  app.get('/staff', async (request) => {
    await requireStaff(request, ['administracion']);
    const result = await db.query('SELECT id,email,display_name,role,active,created_at FROM staff_users ORDER BY display_name');
    return { items: result.rows };
  });

  app.post('/staff', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion']);
    const body = request.body as Record<string, unknown>;
    const email = text(body.email, 254).toLowerCase();
    const name = text(body.displayName, 120);
    const role = text(body.role, 30);
    if (!['administracion','recepcion','gerencia','auxiliar'].includes(role)) throw new ApiError(400, 'Rol inválido');
    const password = text(body.password, 1024);
    const result = await db.query<{id:string}>(
      'INSERT INTO staff_users (email,display_name,role,password_hash) VALUES ($1,$2,$3,$4) RETURNING id',
      [email, name, role, await hashPassword(password)]
    );
    await audit(actor.id, 'staff.create', 'staff_user', result.rows[0]!.id, { role });
    return reply.code(201).send({ id: result.rows[0]!.id });
  });
};

