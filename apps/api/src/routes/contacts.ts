import type { FastifyPluginAsync } from 'fastify';
import {version} from '../consent.js';
import { db, audit } from '../db.js';
import { ApiError, phone, requireStaff, text, uuid } from '../security.js';

const operational = ['administracion','recepcion','auxiliar'] as const;

export const contactRoutes: FastifyPluginAsync = async (app) => {
  app.get('/contacts', async (request) => {
    await requireStaff(request, [...operational]);
    const q = (request.query as { q?: string }).q?.trim() || '';
    const result = await db.query(
      `SELECT c.id,c.full_name,c.phone_e164,c.email,c.identity_verified_at,
       communication_allowed(c) AS allowed,c.consent_state,c.consent_form_date,c.consent_verified_at,c.tags,c.notes,c.updated_at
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
    if ('phone' in body || 'email' in body) fields.push('identity_verified_at=NULL');
    if ('phone' in body) fields.push('consent_form_date=NULL','consent_verified_at=NULL','consent_verified_by=NULL');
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
      "UPDATE contacts SET identity_verified_at=now(),phone_review=false,updated_at=now() WHERE id=$1 AND email IS NOT NULL AND phone_e164 IS NOT NULL RETURNING id",
      [id]
    );
    if (!result.rowCount) throw new ApiError(400, 'El contacto debe tener celular y correo confirmados');
    await audit(actor.id, 'contact.identity.verify', 'contact', id);
    return { ok: true };
  });

  app.post('/contacts/:id/representation',async request=>{
    const actor=await requireStaff(request,['recepcion','administracion']);
    const id=uuid((request.params as {id:string}).id);
    const verified=(request.body as {verified?:boolean})?.verified;
    if(typeof verified!=='boolean')throw new ApiError(400,'Falta el estado de representación');
    const saved=await db.query(`UPDATE contacts SET representation_required=true,
      representative_verified_at=CASE WHEN $2 THEN now() END,updated_at=now(),
      consent_actor=$3,consent_channel='staff',consent_request=NULL,
      consent_evidence=CASE WHEN $2 THEN 'representative_verified' ELSE 'representative_required' END,
      consent_state=CASE WHEN consent_state IN ('revoked','revoking','verify') THEN consent_state ELSE 'pending' END
      WHERE id=$1 AND (NOT $2 OR (representation_required AND NOT phone_review)) RETURNING id`,[id,verified,actor.id]);
    if(!saved.rowCount)throw new ApiError(409,'Verifica el número y el estado del representante');
    await audit(actor.id,'contact.representation','contact',id,{verified});
    return {ok:true};
  });

  app.post('/contacts/:id/request-revocation',async request=>{
    const actor=await requireStaff(request,['recepcion','administracion']);
    const id=uuid((request.params as {id:string}).id);
    const result=await db.query(`UPDATE contacts SET consent_state='revoking',consent_actor=$2,
      consent_channel='staff',consent_request=NULL,consent_evidence='staff_request',updated_at=now()
      WHERE id=$1 AND consent_state NOT IN ('revoking','revoked') RETURNING id`,[id,actor.id]);
    if(!result.rowCount)throw new ApiError(409,'El permiso ya está suspendido por revocación');
    return {ok:true};
  });

  app.post('/contacts/:id/resolve-revocation',async request=>{
    const actor=await requireStaff(request,['recepcion','administracion']);
    const id=uuid((request.params as {id:string}).id);
    const result=await db.query(`UPDATE contacts SET consent_state='revoked',consent_actor=$2,
      consent_channel='staff',consent_request=NULL,updated_at=now()
      WHERE id=$1 AND consent_state='revoking' RETURNING id`,[id,actor.id]);
    if(!result.rowCount)throw new ApiError(409,'No hay revocación pendiente');
    return {ok:true};
  });

  app.post('/contacts/:id/verify-consent', async (request) => {
    const actor = await requireStaff(request, [...operational]);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string, unknown>;
    const formDate = text(body.formDate, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formDate) || Number.isNaN(Date.parse(formDate)) || new Date(formDate).toISOString().slice(0,10)!==formDate || formDate>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota'}).format(new Date())) {
      throw new ApiError(400, 'Fecha del formulario inválida');
    }
    if(typeof body.accepted!=='boolean')throw new ApiError(400,'Registra la decisión firmada');
    const result=await db.query(`UPDATE contacts SET consent_form_date=$2,
      consent_verified_at=CASE WHEN $4 THEN now() END,consent_verified_by=$3,updated_at=now(),
      consent_state=CASE WHEN $4 THEN 'accepted' ELSE 'declined' END,consent_request=NULL,
      consent_actor=$3,consent_channel='paper',consent_version=$5,consent_evidence=$2::date::text
      WHERE id=$1 AND NOT phone_review AND (NOT representation_required OR representative_verified_at IS NOT NULL)
      AND consent_state NOT IN ('revoked','revoking','verify')
      AND ($6::boolean OR EXISTS(SELECT 1 FROM appointments a WHERE a.contact_id=$1
        AND (a.v2_home_visit_id IS NULL OR EXISTS(SELECT 1 FROM v2_home_visits h
          WHERE h.id=a.v2_home_visit_id AND h.assigned_to=$3))
        AND a.kind='domicilio' AND a.status<>'cancelled' AND (a.starts_at AT TIME ZONE 'America/Bogota')::date=$2))
      RETURNING id`,[id,formDate,actor.id,body.accepted,version,actor.role!=='auxiliar']);
    if (!result.rowCount) throw new ApiError(409,'Revisa el domicilio, la fecha o el estado de autorización');
    await audit(actor.id, 'contact.consent.verify', 'contact', id, { formDate });
    return { ok: true };
  });
};

