import type { FastifyPluginAsync } from 'fastify';
import { randomUUID } from 'node:crypto';
import { db, audit } from '../db.js';
import { ApiError, requireStaff, text, uuid } from '../security.js';

export const conversationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/conversations', async (request) => {
    await requireStaff(request, ['administracion','recepcion','auxiliar']);
    const q = (request.query as {q?:string}).q?.trim() || '';
    const result = await db.query(
      `SELECT v.id,v.mode,v.status,v.assigned_to,v.updated_at,c.id AS contact_id,
       c.full_name,c.phone_e164,
       (SELECT m.body FROM messages m WHERE m.conversation_id=v.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
       (SELECT count(*)::int FROM messages m WHERE m.conversation_id=v.id AND m.direction='inbound') AS inbound_count
       FROM conversations v JOIN contacts c ON c.id=v.contact_id
       WHERE ($1='' OR c.full_name ILIKE '%'||$1||'%' OR c.phone_e164 ILIKE '%'||$1||'%')
       ORDER BY v.updated_at DESC LIMIT 100`,
      [q.slice(0,100)]
    );
    return { items: result.rows };
  });

  app.get('/conversations/:id', async (request) => {
    await requireStaff(request, ['administracion','recepcion','auxiliar']);
    const id = uuid((request.params as {id:string}).id);
    const conversation = await db.query(
      `SELECT v.*,(SELECT display_name FROM staff_users WHERE id=v.assigned_to) AS assigned_name,c.full_name,c.phone_e164,c.email FROM conversations v
       JOIN contacts c ON c.id=v.contact_id WHERE v.id=$1`, [id]
    );
    if (!conversation.rowCount) throw new ApiError(404, 'Conversación no encontrada');
    const messages = await db.query(
      'SELECT id,direction,kind,body,delivery_status,created_at FROM messages WHERE conversation_id=$1 ORDER BY created_at ASC LIMIT 500',
      [id]
    );
    return { conversation: conversation.rows[0], messages: messages.rows };
  });

  app.post('/conversations/:id/take', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const result = await db.query(
      "UPDATE conversations SET mode='human',status='open',assigned_to=$2,updated_at=now() WHERE id=$1 AND (assigned_to IS NULL OR assigned_to=$2) RETURNING id",
      [id, actor.id]
    );
    if (!result.rowCount) throw new ApiError(409, 'Otro asesor ya tomó la conversación. Actualiza la bandeja.');
    await audit(actor.id, 'conversation.take', 'conversation', id);
    return { ok: true };
  });

  app.post('/conversations/:id/return', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const result = await db.query(
      "UPDATE conversations SET mode='bot',status='open',assigned_to=NULL,updated_at=now() WHERE id=$1 AND mode='human' AND assigned_to=$2 RETURNING id",
      [id,actor.id]
    );
    if (!result.rowCount) throw new ApiError(404, 'Conversación humana no encontrada');
    await db.query(`UPDATE conversation_state SET current_intent=NULL,pending_intents='{}',
      conversation_stage='idle',selected_services='{}',selected_packages='{}',
      selected_modality=NULL,selected_location=NULL,requested_date=NULL,requested_time=NULL,
      selected_coverage_zone_id=NULL,selected_address=NULL,selected_patient_name=NULL,
      pending_confirmation=NULL,quote_id=NULL,appointment_id=NULL,conversation_mode='bot',
      state_version=state_version+1,updated_at=now() WHERE conversation_id=$1`,[id]);
    await audit(actor.id, 'conversation.return', 'conversation', id);
    return { ok: true };
  });

  app.post('/conversations/:id/close', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const result = await db.query(
      "UPDATE conversations SET mode='bot',status='closed',assigned_to=NULL,updated_at=now() WHERE id=$1 AND mode='human' AND assigned_to=$2 RETURNING id",
      [id,actor.id]
    );
    if (!result.rowCount) throw new ApiError(404, 'Conversación no encontrada');
    await db.query(`UPDATE conversation_state SET current_intent=NULL,pending_intents='{}',
      conversation_stage='idle',selected_services='{}',selected_packages='{}',
      selected_modality=NULL,selected_location=NULL,requested_date=NULL,requested_time=NULL,
      selected_coverage_zone_id=NULL,selected_address=NULL,selected_patient_name=NULL,
      pending_confirmation=NULL,quote_id=NULL,appointment_id=NULL,conversation_mode='bot',
      state_version=state_version+1,updated_at=now() WHERE conversation_id=$1`,[id]);
    await audit(actor.id, 'conversation.close', 'conversation', id);
    return { ok: true };
  });

  app.post('/conversations/:id/reply', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const body = text((request.body as Record<string,unknown>).body, 4096);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{phone_e164:string}>(
        `SELECT COALESCE(c.phone_e164,c.whatsapp_user_id) AS phone_e164 FROM conversations v JOIN contacts c ON c.id=v.contact_id
         WHERE v.id=$1 AND v.status='open' AND v.mode='human' AND v.assigned_to=$2 FOR UPDATE OF v`, [id, actor.id]
      );
      if (!found.rowCount) throw new ApiError(409, 'Primero debes tomar la conversación');
      const messageId = randomUUID();
      await client.query(
        "INSERT INTO messages (id,conversation_id,direction,body,delivery_status,consumer_version,metadata) VALUES ($1,$2,'outbound',$3,'queued',2,$4)",
        [messageId, id, body,JSON.stringify({staffId:actor.id})]
      );
      await client.query(
        "INSERT INTO integration_outbox (kind,dedupe_key,payload,consumer_version,priority) VALUES ('whatsapp.text',$1,$2,2,10)",
        [`staff-reply:${messageId}`, JSON.stringify({ to: found.rows[0]!.phone_e164, text:body, messageId, conversationId:id, staffId:actor.id })]
      );
      await client.query('UPDATE conversations SET updated_at=now() WHERE id=$1', [id]);
      await client.query('COMMIT');
      await audit(actor.id, 'conversation.reply', 'conversation', id, { messageId });
      return reply.code(201).send({ messageId });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
};

