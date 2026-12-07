import type { FastifyPluginAsync } from 'fastify';
import { db, audit } from '../db.js';
import { ApiError, phone, requireStaff, text, uuid } from '../security.js';

const operational = ['administracion','recepcion','auxiliar'] as const;

export const contactRoutes: FastifyPluginAsync = async (app) => {
  app.get('/contacts', async (request) => {
    await requireStaff(request, [...operational]);
    const q = (request.query as { q?: string }).q?.trim() || '';
    const result = await db.query(
      `SELECT c.id,c.full_name,c.phone_e164,c.email,c.identity_verified_at,
       c.consent_form_date,c.consent_verified_at,c.tags,c.notes,c.updated_at
       FROM contacts c WHERE ($1='' OR c.full_name ILIKE '%'||$1||'%' OR c.phone_e164 ILIKE '%'||$1||'%')
       ORDER BY c.updated_at DESC LIMIT 100`,
      [q.slice(0, 100)]
    );
    return { items: result.rows };
  });

  app.post('/contacts', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const body = request.body as Record<string, unknown>;
    const name = text(body.fullName, 150);
    const mobile = phone(body.phone);
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : null;
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
      throw new ApiError(400, 'Correo inválido');
    }
    const result = await db.query<{id:string}>(
      'INSERT INTO contacts (full_name,phone_e164,email) VALUES ($1,$2,$3) RETURNING id',
      [name, mobile, email]
    );
    await audit(actor.id, 'contact.create', 'contact', result.rows[0]!.id);
    return reply.code(201).send({ id: result.rows[0]!.id });
  });

  app.patch('/contacts/:id', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string, unknown>;
    const fields: string[] = [];
    const values: unknown[] = [];
    if ('fullName' in body) { values.push(text(body.fullName, 150)); fields.push(`full_name=$${values.length}`); }
    if ('phone' in body) { values.push(phone(body.phone)); fields.push(`phone_e164=$${values.length}`); }
    if ('email' in body) {
      const email = body.email === null || body.email === '' ? null : text(body.email, 254).toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Correo inválido');
      values.push(email); fields.push(`email=$${values.length}`);
    }
    if ('notes' in body) { values.push(body.notes === null ? null : text(body.notes, 2000)); fields.push(`notes=$${values.length}`); }
    if ('tags' in body) {
      if (!Array.isArray(body.tags) || body.tags.length > 20 || body.tags.some(x => typeof x !== 'string' || x.length > 40)) {
        throw new ApiError(400, 'Etiquetas inválidas');
      }
      values.push(body.tags); fields.push(`tags=$${values.length}`);
    }
    if ('phone' in body || 'email' in body) {
      fields.push('identity_verified_at=NULL','consent_form_date=NULL',
        'consent_verified_at=NULL','consent_verified_by=NULL');
    }
    if (!fields.length) throw new ApiError(400, 'No hay cambios');
    values.push(id);
    const result = await db.query(
      `UPDATE contacts SET ${fields.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id`, values
    );
    if (!result.rowCount) throw new ApiError(404, 'Contacto no encontrado');
    await audit(actor.id, 'contact.update', 'contact', id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.post('/contacts/:id/verify-identity', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const result = await db.query(
      "UPDATE contacts SET identity_verified_at=now(),updated_at=now() WHERE id=$1 AND email IS NOT NULL RETURNING id",
      [id]
    );
    if (!result.rowCount) throw new ApiError(400, 'El contacto debe tener celular y correo confirmados');
    await audit(actor.id, 'contact.identity.verify', 'contact', id);
    return { ok: true };
  });

  app.post('/contacts/:id/verify-consent', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string, unknown>;
    const formDate = text(body.formDate, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formDate) || Number.isNaN(Date.parse(formDate))) {
      throw new ApiError(400, 'Fecha del formulario inválida');
    }
    const result = await db.query(
      `UPDATE contacts SET consent_form_date=$2,consent_verified_at=now(),
       consent_verified_by=$3,updated_at=now() WHERE id=$1 RETURNING id`,
      [id, formDate, actor.id]
    );
    if (!result.rowCount) throw new ApiError(404, 'Contacto no encontrado');
    await audit(actor.id, 'contact.consent.verify', 'contact', id, { formDate });
    return { ok: true };
  });
};

