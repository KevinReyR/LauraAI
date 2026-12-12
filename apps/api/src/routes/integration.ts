import type { FastifyPluginAsync } from 'fastify';
import { createReadStream } from 'node:fs';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { db, audit } from '../db.js';
import { config } from '../config.js';
import { ApiError, phone, requireStaff, requireWorkflow, text, uuid } from '../security.js';
import { bookAppointment, cancelAppointment, findAvailability, rescheduleAppointment, type AvailabilityQuery } from './appointments.js';
import { conversationContext, serviceMention } from '../conversation-context.js';

const requestPhrases = new Set([
  'si', 'ok', 'enviar', 'envialos', 'enviar resultados',
  'quiero mis resultados', 'recibir resultados', 'enviame mis resultados'
]);

function vector(value: unknown): string {
  if (!Array.isArray(value) || value.length !== 1536 ||
      value.some(item => typeof item !== 'number' || !Number.isFinite(item))) {
    throw new ApiError(400, 'El vector debe contener 1536 números finitos');
  }
  return `[${value.join(',')}]`;
}

export const integrationRoutes: FastifyPluginAsync = async (app) => {
  app.post('/integration/inbound', async (request) => {
    requireWorkflow(request);
    const body = request.body as Record<string,unknown>;
    const externalId = text(body.externalId, 200);
    const mobile = phone(body.phone);
    const content = typeof body.body === 'string' ? body.body.slice(0, 4096) : '';
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 150) : `Contacto ${mobile}`;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO contacts (full_name,phone_e164) VALUES ($1,$2) ON CONFLICT (phone_e164) DO NOTHING',
        [name, mobile]
      );
      const contact = await client.query<{id:string}>(
        'SELECT id FROM contacts WHERE phone_e164=$1', [mobile]
      );
      const contactId = contact.rows[0]!.id;
      const conversation = await client.query<{id:string;mode:string}>(
        `INSERT INTO conversations (contact_id) VALUES ($1)
         ON CONFLICT (contact_id,channel) DO UPDATE SET status='open',updated_at=now()
         RETURNING id,mode`, [contactId]
      );
      const { id: conversationId, mode } = conversation.rows[0]!;
      const inserted = await client.query<{id:string}>(
        `INSERT INTO messages (conversation_id,external_id,direction,body,kind)
         VALUES ($1,$2,'inbound',$3,'text') ON CONFLICT (external_id) DO NOTHING RETURNING id`,
        [conversationId, externalId, content]
      );
      if (!inserted.rowCount) {
        await client.query('COMMIT');
        return { duplicate: true, conversationId, contactId, mode };
      }
      let resultNoticeId: string | null = null;
      const normalized = content.trim().toLocaleLowerCase('es-CO').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (mode === 'bot' && requestPhrases.has(normalized)) {
        const notice = await client.query<{id:string}>(
          `SELECT n.id FROM result_notices n JOIN contacts c ON c.id=n.contact_id
           WHERE n.contact_id=$1 AND n.state='notified' AND c.identity_verified_at IS NOT NULL
             AND c.consent_verified_at IS NOT NULL AND c.phone_e164=$2
             AND n.notified_at>now()-interval '7 days'
           ORDER BY n.notified_at DESC LIMIT 1 FOR UPDATE OF n`,
          [contactId,mobile]
        );
        if (notice.rowCount) {
          resultNoticeId = notice.rows[0]!.id;
          await client.query(
            "UPDATE result_notices SET state='requested',requested_at=now() WHERE id=$1", [resultNoticeId]
          );
          const files = await client.query<{file_id:string}>(
            'SELECT file_id FROM result_notice_files WHERE notice_id=$1 ORDER BY file_id', [resultNoticeId]
          );
          for (const file of files.rows) {
            await client.query(
              `INSERT INTO integration_outbox (kind,dedupe_key,payload)
               VALUES ('whatsapp.document',$1,$2) ON CONFLICT (dedupe_key) DO NOTHING`,
              [`result-document:${resultNoticeId}:${file.file_id}`,
               JSON.stringify({ noticeId: resultNoticeId, fileId: file.file_id, to: mobile })]
            );
          }
        }
      }
      await client.query('COMMIT');
      return { duplicate: false, conversationId, contactId, mode, resultNoticeId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  app.post('/integration/outbound', async (request) => {
    requireWorkflow(request);
    const body = request.body as Record<string,unknown>;
    const mobile = phone(body.phone);
    const externalId = text(body.externalId, 200);
    const content = typeof body.body === 'string' ? body.body.slice(0, 4096) : '';
    const conversation = await db.query<{id:string}>(
      `SELECT v.id FROM conversations v JOIN contacts c ON c.id=v.contact_id
       WHERE c.phone_e164=$1`, [mobile]
    );
    if (!conversation.rowCount) throw new ApiError(404, 'Conversación no encontrada');
    await db.query(
      `INSERT INTO messages (conversation_id,external_id,direction,body,kind,delivery_status)
       VALUES ($1,$2,'outbound',$3,'text','sent') ON CONFLICT (external_id) DO NOTHING`,
      [conversation.rows[0]!.id, externalId, content]
    );
    return { ok: true };
  });

  app.post('/integration/conversations/:id/handoff', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const result = await db.query(
      "UPDATE conversations SET mode='human',assigned_to=NULL,status='open',updated_at=now() WHERE id=$1 RETURNING id", [id]
    );
    if (!result.rowCount) throw new ApiError(404, 'Conversación no encontrada');
    await audit(null, 'conversation.handoff', 'conversation', id);
    return { ok: true };
  });

  app.post('/integration/outbox/claim', async (request) => {
    requireWorkflow(request);
    const requestedKind = (request.body as {kind?:string} | undefined)?.kind;
    if (requestedKind && requestedKind !== 'whatsapp.appointment.reminder') {
      throw new ApiError(400, 'Tipo de evento no permitido');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const event = await client.query(
        `SELECT id,kind,payload,attempts FROM integration_outbox
         WHERE consumer_version=1 AND ((status='pending' AND updated_at<now())
           OR (status='failed' AND kind NOT LIKE 'whatsapp.%' AND updated_at<now()-make_interval(secs=>LEAST(300,attempts*30)))
           OR (status='processing' AND kind NOT LIKE 'whatsapp.%' AND updated_at<now()-interval '5 minutes'))
           AND attempts<5
           AND (kind <> 'whatsapp.appointment.reminder' OR $1='whatsapp.appointment.reminder')
           AND ($1::text IS NULL OR kind=$1)
           AND (kind <> 'whatsapp.appointment.reminder' OR EXISTS (
             SELECT 1 FROM appointments a WHERE a.id::text=integration_outbox.payload->>'appointmentId'
               AND a.status='confirmed' AND a.starts_at::text=integration_outbox.payload->>'startsAt'
           ))
           AND (kind NOT IN ('whatsapp.document','whatsapp.result.notice') OR NOT EXISTS (
             SELECT 1 FROM result_notices n JOIN conversations v ON v.contact_id=n.contact_id
             WHERE n.id::text=integration_outbox.payload->>'noticeId' AND v.mode='human'
           ))
         ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`, [requestedKind || null]
      );
      if (!event.rowCount) { await client.query('COMMIT'); return { item: null }; }
      await client.query(
        "UPDATE integration_outbox SET status='processing',attempts=attempts+1,updated_at=now() WHERE id=$1",
        [event.rows[0].id]
      );
      await client.query('COMMIT');
      return { item: event.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  app.post('/integration/reminders/enqueue', async (request) => {
    requireWorkflow(request);
    if (!config.remindersEnabled) return { enabled: false, queued: 0 };
    const result = await db.query(
      `INSERT INTO integration_outbox (kind,dedupe_key,payload)
       SELECT 'whatsapp.appointment.reminder',
              'appointment-reminder:'||a.id::text||':'||a.starts_at::text,
              jsonb_build_object('appointmentId',a.id,'startsAt',a.starts_at::text,
                'to',c.phone_e164)
       FROM appointments a JOIN contacts c ON c.id=a.contact_id
       WHERE a.status='confirmed' AND a.starts_at>=now()+interval '23 hours'
         AND a.starts_at<now()+interval '25 hours'
         AND c.consent_verified_at IS NOT NULL
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`
    );
    return { enabled: true, queued: result.rowCount || 0 };
  });

  app.post('/integration/outbox/:id/complete', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as {success?:boolean;externalId?:string;error?:string};
    if (typeof body?.success !== 'boolean') throw new ApiError(400,'Indica si el envío tuvo éxito');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const event = await client.query<{kind:string;payload:Record<string,string>}>(
        "SELECT kind,payload FROM integration_outbox WHERE id=$1 AND status='processing' FOR UPDATE", [id]
      );
      if (!event.rowCount) throw new ApiError(409, 'Evento no reclamado');
      const { kind, payload } = event.rows[0]!;
      await client.query(
        'UPDATE integration_outbox SET status=$2,last_error=$3,updated_at=now() WHERE id=$1',
        [id, body.success ? 'done' : 'failed', body.success ? null : (body.error || 'Error de integración').slice(0,500)]
      );
      if (kind.startsWith('calendar.') && payload.appointmentId) {
        if (kind === 'calendar.delete' && body.success) {
          await client.query("UPDATE appointments SET sync_state='synced',calendar_event_id=NULL,updated_at=now() WHERE id=$1", [payload.appointmentId]);
        } else {
          await client.query(
            'UPDATE appointments SET sync_state=$2,calendar_event_id=COALESCE($3,calendar_event_id),updated_at=now() WHERE id=$1',
            [payload.appointmentId, body.success ? 'synced' : 'failed', body.externalId || payload.calendarEventId || null]
          );
        }
      }
      if (kind === 'whatsapp.result.notice' && payload.noticeId) {
        await client.query(
          "UPDATE result_notices SET state=$2,notified_at=CASE WHEN $3 THEN now() ELSE notified_at END WHERE id=$1",
          [payload.noticeId, body.success ? 'notified' : 'failed', Boolean(body.success)]
        );
        if (body.success) {
          const conversation = await client.query<{id:string}>(
            `INSERT INTO conversations (contact_id)
             SELECT contact_id FROM result_notices WHERE id=$1
             ON CONFLICT (contact_id,channel) DO UPDATE SET status='open',updated_at=now()
             RETURNING id`,[payload.noticeId]
          );
          await client.query(
            `INSERT INTO messages (conversation_id,external_id,direction,body,kind,delivery_status,metadata)
             VALUES ($1,$2,'outbound','Aviso de disponibilidad de resultados','text','sent',$3)
             ON CONFLICT (external_id) DO NOTHING`,
            [conversation.rows[0]!.id,`result-notice:${payload.noticeId}`,JSON.stringify({noticeId:payload.noticeId,metaId:body.externalId||null})]
          );
        }
      }
      if (kind === 'whatsapp.appointment.reminder' && body.success && payload.appointmentId) {
        const conversation = await client.query<{id:string}>(
          `INSERT INTO conversations (contact_id)
           SELECT contact_id FROM appointments WHERE id=$1
           ON CONFLICT (contact_id,channel) DO UPDATE SET updated_at=now()
           RETURNING id`, [payload.appointmentId]
        );
        if (conversation.rowCount) await client.query(
          `INSERT INTO messages (conversation_id,external_id,direction,body,kind,delivery_status,metadata)
           VALUES ($1,$2,'outbound','Recordatorio de cita y preparación','text','sent',$3)
           ON CONFLICT (external_id) DO NOTHING`,
          [conversation.rows[0]!.id,`appointment-reminder:${payload.appointmentId}:${payload.startsAt}`,
            JSON.stringify({appointmentId:payload.appointmentId,metaId:body.externalId||null})]
        );
      }
      if (kind === 'whatsapp.document' && payload.noticeId) {
        if (!body.success) {
          await client.query("UPDATE result_notices SET state='failed' WHERE id=$1", [payload.noticeId]);
        } else {
          const conversation = await client.query<{id:string}>(
            `SELECT v.id FROM conversations v JOIN result_notices n ON n.contact_id=v.contact_id
             WHERE n.id=$1`,[payload.noticeId]
          );
          if (conversation.rowCount) {
            await client.query(
              `INSERT INTO messages (conversation_id,external_id,direction,body,kind,delivery_status,metadata)
               VALUES ($1,$2,'outbound','PDF protegido enviado','document','sent',$3)
               ON CONFLICT (external_id) DO NOTHING`,
              [conversation.rows[0]!.id,`result-document:${payload.noticeId}:${payload.fileId}`,
                JSON.stringify({noticeId:payload.noticeId,fileId:payload.fileId,metaId:body.externalId||null})]
            );
          }
          const remaining = await client.query<{count:string}>(
            `SELECT count(*)::text AS count FROM integration_outbox
             WHERE kind='whatsapp.document' AND payload->>'noticeId'=$1 AND status<>'done'`,
            [payload.noticeId]
          );
          if (Number(remaining.rows[0]!.count) === 0) {
            await client.query("UPDATE result_notices SET state='sent',sent_at=now() WHERE id=$1", [payload.noticeId]);
          }
        }
      }
      if (kind === 'whatsapp.text' && payload.messageId) {
        await client.query('UPDATE messages SET delivery_status=$2,external_id=COALESCE($3,external_id) WHERE id=$1',
          [payload.messageId, body.success ? 'sent' : 'failed', body.externalId || null]);
      }
      await client.query('COMMIT');
      return { ok: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  app.get('/operations/events', async (request) => {
    await requireStaff(request, ['administracion','recepcion']);
    const rows = await db.query(
      `SELECT id,kind,status,attempts,last_error,created_at,updated_at FROM integration_outbox
       WHERE status IN ('failed','processing') ORDER BY updated_at DESC LIMIT 100`
    );
    return { items: rows.rows };
  });

  app.post('/operations/events/:id/retry', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const id = uuid((request.params as {id:string}).id);
    const confirmedNoSend = (request.body as {confirmedNoSend?:boolean} | undefined)?.confirmedNoSend === true;
    const result = await db.query(
      `UPDATE integration_outbox SET status='pending',attempts=0,last_error=NULL,updated_at=now()
       WHERE id=$1 AND (status='failed' OR (status='processing' AND updated_at<now()-interval '5 minutes'))
         AND (kind NOT LIKE 'whatsapp.%' OR $2=true)
       RETURNING kind`, [id,confirmedNoSend]
    );
    if (!result.rowCount) throw new ApiError(409, 'El evento no está listo para reintentar o falta confirmar el envío de WhatsApp');
    await audit(actor.id, 'integration.retry', 'integration_outbox', id,
      { kind: result.rows[0].kind, confirmedNoSend });
    return { ok: true };
  });

  app.get('/integration/files/:id', async (request, reply) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const eventId = uuid((request.query as {eventId?:string}).eventId);
    const found = await db.query<{storage_key:string;original_name:string}>(
      `SELECT f.storage_key,f.original_name FROM result_files f
       JOIN result_notice_files nf ON nf.file_id=f.id
       JOIN result_notices n ON n.id=nf.notice_id AND n.contact_id=f.contact_id
       JOIN contacts c ON c.id=n.contact_id
       JOIN conversations v ON v.contact_id=c.id AND v.mode='bot'
       JOIN integration_outbox o ON o.id=$2 AND o.kind='whatsapp.document'
         AND o.consumer_version=1 AND o.status='processing'
       WHERE f.id=$1 AND o.payload->>'fileId'=f.id::text
         AND o.payload->>'noticeId'=n.id::text AND o.payload->>'to'=c.phone_e164
         AND n.consumer_version=1 AND n.state IN ('requested','sent','failed')
         AND n.requested_at IS NOT NULL
         AND c.identity_verified_at IS NOT NULL AND c.consent_verified_at IS NOT NULL`, [id,eventId]
    );
    const file = found.rows[0];
    if (!file) throw new ApiError(404, 'Resultado no encontrado');
    await audit(null, 'result.integration.read', 'result_file', id);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Disposition', `attachment; filename="${file.original_name.replace(/["\\]/g,'_')}"`);
    return reply.type('application/pdf').send(createReadStream(join(config.dataDir, file.storage_key)));
  });

  app.get('/integration/knowledge/:id', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const found = await db.query(
      "SELECT id,title,body,version,is_test FROM knowledge_documents WHERE id=$1 AND status='published'", [id]
    );
    if (!found.rowCount) throw new ApiError(404, 'Documento no publicado');
    return { document: found.rows[0] };
  });

  app.post('/integration/knowledge/:id/chunks', {bodyLimit:5*1024*1024}, async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as {version?:number;chunks?:Array<{content:string;embedding:number[]}>};
    if (!Number.isInteger(body?.version) || !Array.isArray(body.chunks) ||
        body.chunks.length < 1 || body.chunks.length > 100) {
      throw new ApiError(400, 'Versión y fragmentos requeridos');
    }
    const chunks = body.chunks.map(item => ({content:text(item?.content,3000),embedding:vector(item?.embedding)}));
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const document = await client.query<{version:number}>(
        "SELECT version FROM knowledge_documents WHERE id=$1 AND status='published' FOR UPDATE",[id]
      );
      if (!document.rowCount || document.rows[0]!.version !== body.version) {
        throw new ApiError(409,'La versión publicada cambió; vuelve a indexar');
      }
      await client.query('DELETE FROM knowledge_chunks WHERE document_id=$1',[id]);
      for (let index=0; index<chunks.length; index++) {
        const chunk = chunks[index]!;
        await client.query(
          `INSERT INTO knowledge_chunks (document_id,document_version,chunk_index,content,embedding)
           VALUES ($1,$2,$3,$4,$5::vector)`,
          [id,body.version,index,chunk.content,chunk.embedding]
        );
      }
      await client.query('COMMIT');
      return {ok:true,count:chunks.length};
    } catch(error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {client.release();}
  });

  app.post('/integration/knowledge/search', async (request) => {
    requireWorkflow(request);
    const body = request.body as {embedding?:number[];limit?:number};
    const embedding = vector(body?.embedding);
    const limit = Number(body.limit || 5);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new ApiError(400,'Límite inválido');
    const found = await db.query(
      `SELECT d.id AS document_id,d.title,k.content,1-(k.embedding <=> $1::vector) AS similarity
       FROM knowledge_chunks k JOIN knowledge_documents d ON d.id=k.document_id
       WHERE d.status='published' AND d.version=k.document_version AND k.embedding IS NOT NULL
       ORDER BY k.embedding <=> $1::vector LIMIT $2`,[embedding,limit]
    );
    return {items:found.rows};
  });

  app.get('/integration/catalog', async (request) => {
    requireWorkflow(request);
    const query = (request.query as {q?:string}).q?.trim() || '';
    const services = await db.query(
      `SELECT id,name,category,price_cop,duration_minutes,preparation,is_test
       FROM services WHERE active=true AND ($1='' OR name ILIKE '%'||$1||'%') ORDER BY name LIMIT 30`,
      [query.slice(0,100)]
    );
    const locations = await db.query('SELECT id,name,address,hours,is_test FROM locations WHERE active=true ORDER BY name');
    return { services: services.rows, locations: locations.rows };
  });

  app.get('/integration/availability', async (request) => {
    requireWorkflow(request);
    return findAvailability(request.query as AvailabilityQuery);
  });

  app.get('/integration/appointments/:id', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const found = await db.query(
      `SELECT a.*,c.full_name,c.phone_e164,s.name AS service_name,l.name AS location_name
       FROM appointments a JOIN contacts c ON c.id=a.contact_id
       LEFT JOIN services s ON s.id=a.service_id LEFT JOIN locations l ON l.id=a.location_id
       WHERE a.id=$1`, [id]
    );
    if (!found.rowCount) throw new ApiError(404, 'Cita no encontrada');
    return { appointment: found.rows[0] };
  });

  app.get('/integration/appointments', async (request) => {
    requireWorkflow(request);
    const mobile = phone((request.query as {phone?:string}).phone);
    const found = await db.query(
      `SELECT a.id,a.kind,a.service_id,a.location_id,a.starts_at,a.status,s.name AS service_name
       FROM appointments a JOIN contacts c ON c.id=a.contact_id
       LEFT JOIN services s ON s.id=a.service_id
       WHERE c.phone_e164=$1 AND a.status='confirmed' AND a.starts_at>now()
       ORDER BY a.starts_at LIMIT 10`,[mobile]
    );
    const recent = await db.query<{body:string;direction:string}>(
      `SELECT m.body,m.direction FROM messages m
       JOIN conversations v ON v.id=m.conversation_id
       JOIN contacts c ON c.id=v.contact_id
       WHERE c.phone_e164=$1 AND m.created_at>now()-interval '2 hours'
         AND m.kind='text' AND m.direction IN ('inbound','outbound')
       ORDER BY m.created_at DESC,m.id DESC LIMIT 16`, [mobile]
    );
    return {items:found.rows,context:conversationContext(recent.rows)};
  });

  app.post('/integration/offers', async (request) => {
    requireWorkflow(request);
    const body = request.body as AvailabilityQuery & {phone?:string;appointmentId?:string};
    const mobile = phone(body.phone);
    const contact = await db.query<{id:string}>('SELECT id FROM contacts WHERE phone_e164=$1',[mobile]);
    if (!contact.rowCount) throw new ApiError(404,'Contacto no encontrado');
    const appointmentId = body.appointmentId ? uuid(body.appointmentId) : null;
    let serviceId = body.serviceId ? uuid(body.serviceId) : null;
    let locationId = body.locationId ? uuid(body.locationId) : null;
    if (appointmentId) {
      const original = await db.query<{kind:string;service_id:string|null;location_id:string|null}>(
        `SELECT kind,service_id,location_id FROM appointments WHERE id=$1 AND contact_id=$2 AND status='confirmed'`,
        [appointmentId,contact.rows[0]!.id]
      );
      if (!original.rowCount || original.rows[0]!.kind!==body.kind) throw new ApiError(409,'Cita incompatible');
      serviceId = original.rows[0]!.service_id;
      locationId ||= original.rows[0]!.location_id;
    }
    if (!serviceId) {
      const [services, recent] = await Promise.all([
        db.query<{id:string;name:string}>('SELECT id,name FROM services WHERE active=true'),
        db.query<{body:string;direction:string}>(
          `SELECT m.body,m.direction FROM messages m JOIN conversations v ON v.id=m.conversation_id
           WHERE v.contact_id=$1 AND m.kind='text'
             AND m.created_at>now()-interval '2 hours'
           ORDER BY m.created_at DESC,m.id DESC LIMIT 20`, [contact.rows[0]!.id]
        )
      ]);
      serviceId = serviceMention(recent.rows, services.rows);
      if (!serviceId) return {items:[],message:'¿Qué servicio necesitas para la cita? Indícame el nombre del examen o procedimiento.'};
    }
    if (body.kind==='sede' && !locationId) {
      const locations=await db.query<{id:string;name:string}>('SELECT id,name FROM locations WHERE active=true ORDER BY name LIMIT 10');
      if (locations.rows.length!==1) {
        return {items:[],message:`Indica la sede para consultar cupos: ${locations.rows.map(item=>item.name).join(', ')||'ninguna sede configurada'}.`};
      }
      locationId=locations.rows[0]!.id;
    }
    const available = await findAvailability({...body,locationId:locationId||undefined,serviceId:serviceId||undefined});
    const service = serviceId ? await db.query<{duration_minutes:number}>(
      'SELECT duration_minutes FROM services WHERE id=$1 AND active=true',[serviceId]
    ) : null;
    if (serviceId && !service?.rowCount) throw new ApiError(404,'Servicio no encontrado');
    const selected = available.items.filter(item =>
      !service || Number(item.slot_minutes)>=Number(service.rows[0]!.duration_minutes)
    ).slice(0,5) as Array<{rule_id:string;starts_at:Date}>;
    if (!selected.length) return {items:[],message:'No hay cupos disponibles para esa fecha. Indica otra fecha o pide ayuda a Recepción.'};
    const offered: Array<{code:string;startsAt:string;kind:string}> = [];
    for (const slot of selected) {
      for (let attempt=0;attempt<5;attempt++) {
        const code = String(randomInt(100000,1000000));
        try {
          await db.query(
            `INSERT INTO appointment_offers (code,contact_id,appointment_id,service_id,rule_id,starts_at)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [code,contact.rows[0]!.id,appointmentId,serviceId,slot.rule_id,slot.starts_at]
          );
          offered.push({code,startsAt:new Date(slot.starts_at).toISOString(),kind:body.kind!});
          break;
        } catch(error) {
          if ((error as {code?:string}).code!=='23505' || attempt===4) throw error;
        }
      }
    }
    const lines=offered.map(item=>`${new Date(item.startsAt).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'short',timeStyle:'short'})}: ${item.code}`);
    const instruction=body.kind==='domicilio'
      ? 'Responde con el código de 6 dígitos y tu dirección, separados por un espacio.'
      : 'Responde con el código de 6 dígitos para confirmar.';
    const serviceName = (await db.query<{name:string}>('SELECT name FROM services WHERE id=$1',[serviceId])).rows[0]?.name;
    const heading = appointmentId ? `Para cambiar tu cita de ${serviceName||'laboratorio'}, estos son los cupos disponibles:` : `Cupos disponibles para ${serviceName||'el servicio solicitado'}:`;
    return {items:offered,message:`${heading}\n${lines.join('\n')}\n${instruction} Los códigos vencen en 30 minutos.`};
  });

  app.post('/integration/offers/redeem', async (request) => {
    requireWorkflow(request);
    const body = request.body as {phone?:string;code?:string;address?:string};
    const mobile = phone(body.phone);
    if (typeof body.code!=='string' || !/^\d{6}$/.test(body.code)) throw new ApiError(400,'Código de 6 dígitos requerido');
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const found=await client.query<{
        id:string;contact_id:string;appointment_id:string|null;service_id:string|null;
        rule_id:string;starts_at:Date;kind:string;fulfilled_appointment_id:string|null
      }>(
        `SELECT o.*,r.kind FROM appointment_offers o JOIN contacts c ON c.id=o.contact_id
         JOIN availability_rules r ON r.id=o.rule_id
         WHERE o.code=$1 AND c.phone_e164=$2 AND o.expires_at>now() FOR UPDATE OF o`,
        [body.code,mobile]
      );
      const offer=found.rows[0];
      if (!offer) throw new ApiError(404,'Código vencido o no encontrado');
      if (offer.fulfilled_appointment_id) {
        await client.query('COMMIT');
        return {id:offer.fulfilled_appointment_id,startsAt:offer.starts_at.toISOString(),kind:offer.kind,
          rescheduled:Boolean(offer.appointment_id),duplicate:true};
      }
      if (offer.kind==='domicilio' && !offer.appointment_id && !body.address?.trim()) {
        throw new ApiError(400,'Indica la dirección después del código');
      }
      let appointmentId:string;
      if (offer.appointment_id) {
        await rescheduleAppointment(offer.appointment_id,offer.rule_id,offer.starts_at.toISOString(),null,client);
        if (offer.service_id) await client.query(
          'UPDATE appointments SET service_id=$1,updated_at=now() WHERE id=$2 AND service_id IS NULL',
          [offer.service_id,offer.appointment_id]
        );
        appointmentId=offer.appointment_id;
      } else {
        const created=await bookAppointment({
          contactId:offer.contact_id,serviceId:offer.service_id,ruleId:offer.rule_id,
          startsAt:offer.starts_at.toISOString(),address:body.address
        },null,client);
        appointmentId=created.id;
      }
      await client.query(
        'UPDATE appointment_offers SET redeemed_at=now(),fulfilled_appointment_id=$2 WHERE id=$1',
        [offer.id,appointmentId]
      );
      await client.query(
        'INSERT INTO audit_log (actor_id,action,entity_type,entity_id,detail) VALUES (NULL,$1,$2,$3,$4)',
        [offer.appointment_id?'appointment.reschedule':'appointment.create','appointment',appointmentId,
          JSON.stringify({via:'whatsapp.offer',offerId:offer.id})]
      );
      await client.query('COMMIT');
      return {id:appointmentId,startsAt:offer.starts_at.toISOString(),kind:offer.kind,
        rescheduled:Boolean(offer.appointment_id),duplicate:false};
    } catch(error) {
      await client.query('ROLLBACK');throw error;
    } finally {client.release();}
  });

  app.post('/integration/appointments', async (request, reply) => {
    requireWorkflow(request);
    const body = request.body as {phone?:string;serviceId?:string;ruleId:string;startsAt:string;address?:string};
    const mobile = phone(body.phone);
    const contact = await db.query<{id:string}>('SELECT id FROM contacts WHERE phone_e164=$1', [mobile]);
    if (!contact.rowCount) throw new ApiError(404, 'Contacto no encontrado');
    const booked = await bookAppointment({
      contactId: contact.rows[0]!.id, serviceId: body.serviceId,
      ruleId: body.ruleId, startsAt: body.startsAt, address: body.address
    }, null);
    return reply.code(201).send(booked);
  });

  app.post('/integration/appointments/:id/cancel', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const mobile = phone((request.body as {phone?:string}).phone);
    const found = await db.query(
      `SELECT a.id FROM appointments a JOIN contacts c ON c.id=a.contact_id
       WHERE a.id=$1 AND c.phone_e164=$2`, [id, mobile]
    );
    if (!found.rowCount) throw new ApiError(404, 'Cita del contacto no encontrada');
    await cancelAppointment(id, null);
    return { ok: true };
  });

  app.post('/integration/appointments/:id/reschedule', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as {phone?:string;ruleId:string;startsAt:string};
    const mobile = phone(body.phone);
    const found = await db.query(
      `SELECT a.id FROM appointments a JOIN contacts c ON c.id=a.contact_id
       WHERE a.id=$1 AND c.phone_e164=$2`, [id, mobile]
    );
    if (!found.rowCount) throw new ApiError(404, 'Cita del contacto no encontrada');
    await rescheduleAppointment(id, body.ruleId, body.startsAt, null);
    return { ok: true };
  });
};

