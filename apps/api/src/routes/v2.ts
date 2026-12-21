import {requestConsent,consentInbound,policyUrl} from '../consent.js';
import type { FastifyPluginAsync } from 'fastify';
import { APPOINTMENT_REMINDER_TEXT } from './v2-reminders.js';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { db } from '../db.js';
import { ApiError, requireStaff, requireWorkflow, sha256, text, uuid, whatsappRecipient } from '../security.js';

const supportedKinds = new Set([
  'whatsapp.text', 'whatsapp.assistant.reply', 'whatsapp.appointment.confirmation',
  'whatsapp.appointment.reminder', 'whatsapp.appointment.rescheduled',
  'whatsapp.appointment.cancelled', 'whatsapp.result.notice', 'whatsapp.document',
  'calendar.upsert', 'calendar.delete', 'knowledge.reindex',
  'staff.notification', 'conversation.handoff'
]);

type ClaimedEvent = {
  id: string; kind: string; payload: unknown; attempts: number;
  claim_token: string; locked_until: Date;
};

export const v2Routes: FastifyPluginAsync = async (app) => {
  app.post('/integration/v2/outbox/:id/authorize',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const token=uuid((request.body as {claimToken?:unknown})?.claimToken);
    const found=await db.query<{kind:string;payload:Record<string,unknown>}>(
      `SELECT kind,payload FROM integration_outbox WHERE id=$1 AND consumer_version=2
        AND status='processing' AND claim_token=$2 AND locked_until>now()`,[id,token]);
    if(!found.rowCount) throw new ApiError(409,'Evento no reclamado');
    const {kind,payload}=found.rows[0]!;
    if(!kind.startsWith('whatsapp.')) return {authorized:true};
    const recipient=typeof payload.to==='string'?payload.to:'';
    const conversation=await db.query<{mode:string}>(`SELECT v.mode FROM conversations v
      JOIN contacts c ON c.id=v.contact_id WHERE (c.phone_e164=$1 OR c.whatsapp_user_id=$1)`,[recipient]);
    if(payload.contactId||payload.consentRequest||payload.conversationId){
      const valid=await db.query(`SELECT 1 FROM contacts c JOIN conversations v ON v.contact_id=c.id
        WHERE COALESCE(c.phone_e164,c.whatsapp_user_id)=$1 AND ($2::uuid IS NULL OR c.id=$2)
        AND ($3::uuid IS NULL OR c.consent_request=$3) AND ($4::uuid IS NULL OR v.id=$4)`,
        [recipient,payload.contactId,payload.consentRequest,payload.conversationId]);
      if(!valid.rowCount||(payload.consentRequest&&!policyUrl()))return {authorized:false,reason:'STALE_RECIPIENT'};
    }
    if((kind.startsWith('whatsapp.appointment.')||kind==='whatsapp.text')&&payload.appointmentId){
      const target=await db.query(`SELECT 1 FROM appointments a JOIN contacts c ON c.id=a.contact_id
        WHERE a.id=$1 AND COALESCE(c.phone_e164,c.whatsapp_user_id)=$2
          AND ($3::boolean OR communication_allowed(c))`,[payload.appointmentId,recipient,kind==='whatsapp.appointment.confirmation']);
      if(!target.rowCount)return {authorized:false,reason:'STALE_RECIPIENT'};
    }
    if(!conversation.rowCount) return {authorized:false,reason:'NO_RECIPIENT'};
    // Only a recorded staff reply can bypass the pause on automated messages.
    if(kind==='whatsapp.text'&&payload.staffId){
      const queued=await db.query(`SELECT 1 FROM messages m JOIN conversations v ON v.id=m.conversation_id
        JOIN contacts c ON c.id=v.contact_id JOIN staff_users u ON u.id=$3
        WHERE m.id=$1 AND m.conversation_id=$2 AND m.direction='outbound' AND m.consumer_version=2
          AND m.delivery_status='queued' AND m.metadata->>'staffId'=u.id::text
          AND u.active AND u.role IN ('administracion','recepcion') AND m.body=$4
          AND COALESCE(c.phone_e164,c.whatsapp_user_id)=$5`,
        [payload.messageId,payload.conversationId,payload.staffId,payload.text,recipient]);
      return queued.rowCount?{authorized:true}:{authorized:false,reason:'STALE_STAFF_REPLY'};
    }
    if(conversation.rows[0]!.mode==='human'&&payload.handoff!==true)
      return {authorized:false,reason:'HUMAN_PAUSE'};
    if(kind==='whatsapp.result.notice'||kind==='whatsapp.document'){
      if(process.env.SAINSA_V2_RESULTS_ENABLED!=='true'||!process.env.SAINSA_RESULT_TEMPLATE)
        return {authorized:false,reason:'RESULTS_DISABLED'};
      const status=kind==='whatsapp.document'?'requested':'pending';
      const valid=await db.query(`SELECT 1 FROM result_notices n JOIN contacts c ON c.id=n.contact_id
        WHERE n.id::text=$1 AND n.consumer_version=2 AND n.state=$2 AND (c.phone_e164=$3 OR c.whatsapp_user_id=$3)
          AND c.identity_verified_at IS NOT NULL AND c.email IS NOT NULL
          AND communication_allowed(c)`,
        [payload.noticeId,status,recipient]);
      if(!valid.rowCount) return {authorized:false,reason:'RESULT_AUTHORIZATION_CHANGED'};
    }
    if(kind==='whatsapp.appointment.reminder'){
      const invalidated=await db.query(`SELECT 1 FROM integration_outbox o
        JOIN appointments a ON a.id::text=o.payload->>'appointmentId'
        JOIN consent_history h ON h.contact_id=a.contact_id
        WHERE o.id=$1 AND h.recorded_at>o.created_at AND h.state NOT IN ('accepted','legacy')`,[id]);
      if(invalidated.rowCount)return {authorized:false,reason:'REMINDER_OBSOLETE'};
      if(process.env.SAINSA_V2_REMINDERS_ENABLED!=='true'||
        !process.env.SAINSA_APPOINTMENT_REMINDER_TEMPLATE)
        return {authorized:false,reason:'REMINDERS_DISABLED'};
      const valid=await db.query(`SELECT 1 FROM appointments a JOIN contacts c ON c.id=a.contact_id
        JOIN v2_reminder_policy p ON p.key=$4
        WHERE a.id::text=$1 AND a.status='confirmed' AND a.starts_at::text=$2
          AND a.sync_state='synced' AND (c.phone_e164=$3 OR c.whatsapp_user_id=$3)
          AND communication_allowed(c)
          AND p.enabled=true AND p.approved_text=$5`,
        [payload.appointmentId,payload.startsAt,recipient,payload.policyKey,
          APPOINTMENT_REMINDER_TEXT]);
      if(!valid.rowCount) return {authorized:false,reason:'REMINDER_OBSOLETE'};
    }
    return {authorized:true};
  });
  app.get('/operations/v2/monitoring', async (request) => {
    await requireStaff(request,['administracion','recepcion']);
    const [counts,incidents]=await Promise.all([
      db.query<{pending:string;failed:string;oldest_pending_seconds:number|null}>(
        `SELECT count(*) FILTER(WHERE status='pending')::text AS pending,
           count(*) FILTER(WHERE status='failed')::text AS failed,
           EXTRACT(EPOCH FROM now()-min(created_at) FILTER(WHERE status='pending'))::int
             AS oldest_pending_seconds
         FROM integration_outbox WHERE consumer_version=2`
      ),
      db.query(
        `SELECT id,workflow_name,error_code,severity,created_at
         FROM v2_technical_incidents ORDER BY created_at DESC LIMIT 25`
      )
    ]);
    return {queue:counts.rows[0],incidents:incidents.rows};
  });
  app.post('/integration/v2/appointments/:id/cancel/prepare', async (request) => {
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const mobile=whatsappRecipient((request.body as {phone?:unknown})?.phone);
    const requestId=randomUUID();
    const code=String(randomInt(100000,1000000));
    const inserted=await db.query(
      `INSERT INTO v2_cancellation_requests
         (id,appointment_id,contact_id,appointment_version,code_hash)
       SELECT $1,a.id,a.contact_id,a.updated_at,$4
       FROM appointments a JOIN contacts c ON c.id=a.contact_id
       WHERE a.id=$2 AND (c.phone_e164=$3 OR c.whatsapp_user_id=$3) AND a.status='confirmed'
         AND a.starts_at>now() AND a.v2_home_visit_id IS NULL
       RETURNING id`,
      [requestId,id,mobile,sha256(`${requestId}:${code}`)]
    );
    if (!inserted.rowCount) throw new ApiError(404,'Cita activa no encontrada');
    return {requestId,code,expiresInSeconds:600,
      message:'Para cancelar esta cita, responde con el código de confirmación.'};
  });

  app.post('/integration/v2/appointments/:id/cancel/confirm', async (request) => {
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {phone?:unknown;requestId?:unknown;code?:unknown};
    const mobile=whatsappRecipient(body?.phone);
    const requestId=uuid(body?.requestId);
    const code=typeof body.code==='string' && /^\d{6}$/.test(body.code) ? body.code : '';
    if (!code) throw new ApiError(400,'Código de confirmación inválido');
    const client=await db.connect();
    let committed=false;
    try {
      await client.query('BEGIN');
      const pending=await client.query<{code_hash:string;attempts:number}>(
        `SELECT r.code_hash,r.attempts FROM v2_cancellation_requests r
         JOIN contacts c ON c.id=r.contact_id
         WHERE r.id=$1 AND r.appointment_id=$2 AND (c.phone_e164=$3 OR c.whatsapp_user_id=$3)
           AND r.consumed_at IS NULL AND r.expires_at>now() FOR UPDATE OF r`,
        [requestId,id,mobile]
      );
      if (!pending.rowCount || pending.rows[0]!.attempts>=5) {
        throw new ApiError(409,'Confirmación vencida o no disponible');
      }
      const expected=Buffer.from(pending.rows[0]!.code_hash,'hex');
      const actual=Buffer.from(sha256(`${requestId}:${code}`),'hex');
      if (!timingSafeEqual(expected,actual)) {
        await client.query(
          'UPDATE v2_cancellation_requests SET attempts=attempts+1 WHERE id=$1',[requestId]
        );
        await client.query('COMMIT');
        committed=true;
        throw new ApiError(400,'Código de confirmación incorrecto');
      }
      const changed=await client.query(
        `UPDATE appointments SET status='cancelled',sync_state='pending',
           consumer_version=2,updated_at=now()
         WHERE id=$1 AND status='confirmed' AND v2_home_visit_id IS NULL
           AND updated_at=(SELECT appointment_version FROM v2_cancellation_requests WHERE id=$2)
           AND starts_at>now()
         RETURNING id`,[id,requestId]
      );
      if (!changed.rowCount) throw new ApiError(409,'La cita cambió; solicita una nueva confirmación');
      await client.query(
        'UPDATE v2_cancellation_requests SET consumed_at=now() WHERE id=$1',[requestId]
      );
      await client.query(
        `INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
         VALUES('calendar.delete',$1,$2,2,30)`,
        [`v2-calendar-delete:${requestId}`,JSON.stringify({appointmentId:id})]
      );
      await client.query(
        `INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
         VALUES(NULL,'appointment.cancel.v2','appointment',$1,$2)`,
        [id,JSON.stringify({requestId})]
      );
      await client.query('COMMIT');
      committed=true;
      return {success:true,appointmentId:id,status:'cancelled'};
    } catch(error) {
      if (!committed) await client.query('ROLLBACK');
      throw error;
    } finally {client.release();}
  });

  app.post('/integration/v2/conversations/:id/handoff', async (request) => {
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {reason?:unknown;correlationId?:unknown;requestId?:unknown};
    const requestId=uuid(body?.requestId);
    const reason=text(body?.reason,80);
    const reasons=new Set(['requested','no_information','clinical_special','booking_problem',
      'results_problem','complaint','commercial_conflict','system_failure']);
    if (!reasons.has(reason)) throw new ApiError(400,'Motivo de transferencia inválido');
    const correlationId=typeof body.correlationId==='string'
      ? body.correlationId.slice(0,100) : null;
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const current=await client.query<{contact_id:string;mode:string}>(
        'SELECT contact_id,mode FROM conversations WHERE id=$1 FOR UPDATE',[id]
      );
      if (!current.rowCount) throw new ApiError(404,'Conversación no encontrada');
      const alreadyHuman=current.rows[0]!.mode==='human';
      if (!alreadyHuman) {
        await client.query(
          "UPDATE conversations SET mode='human',assigned_to=NULL,status='open',updated_at=now() WHERE id=$1",[id]
        );
        await client.query(
          `UPDATE conversation_state SET conversation_mode='human',state_version=state_version+1,
             updated_at=now() WHERE conversation_id=$1`,[id]
        );
        await client.query(
          `INSERT INTO integration_outbox(kind,dedupe_key,payload,priority,consumer_version)
           VALUES('staff.notification',$1,$2,20,2) ON CONFLICT(dedupe_key) DO NOTHING`,
          [`v2-handoff:${requestId}`,JSON.stringify({conversationId:id,reason,correlationId})]
        );
        await client.query(
          `INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
           VALUES(NULL,'conversation.handoff.v2','conversation',$1,$2)`,
          [id,JSON.stringify({reason,correlationId})]
        );
      }
      await client.query('COMMIT');
      return {success:true,mode:'human',alreadyHuman};
    } catch(error) {
      await client.query('ROLLBACK');throw error;
    } finally {client.release();}
  });

  app.post('/integration/v2/incidents', async (request) => {
    requireWorkflow(request);
    const body=request.body as Record<string,unknown>;
    const workflowName=text(body?.workflowName,100);
    const errorCode=text(body?.errorCode,80);
    const severity=text(body?.severity,20);
    if (!['low','medium','high','critical'].includes(severity)) {
      throw new ApiError(400,'Severidad inválida');
    }
    if (!/^[a-zA-Z0-9_.-]+$/.test(errorCode)) {
      throw new ApiError(400,'Código de error inválido');
    }
    const correlationId=typeof body.correlationId==='string'
      ? body.correlationId.slice(0,100) : null;
    // Never accept raw exception messages, payloads, patient data or secrets.
    const inserted=await db.query<{id:string}>(
      `INSERT INTO v2_technical_incidents(correlation_id,workflow_name,error_code,severity)
       VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
      [correlationId,workflowName,errorCode,severity]
    );
    const existing=inserted.rows[0] ?? (await db.query<{id:string}>(
      `SELECT id FROM v2_technical_incidents
       WHERE correlation_id=$1 AND workflow_name=$2 AND error_code=$3`,
      [correlationId,workflowName,errorCode]
    )).rows[0];
    return {success:true,id:existing!.id,duplicate:!inserted.rowCount};
  });

  app.get('/integration/v2/metrics', async (request) => {
    requireWorkflow(request);
    const [messages, outbox, incidents] = await Promise.all([
      db.query<{received:string;processed:string;failed:string}>(
        `SELECT count(*)::text AS received,
           count(*) FILTER(WHERE processing_status='processed')::text AS processed,
           count(*) FILTER(WHERE processing_status='failed')::text AS failed
         FROM messages WHERE direction='inbound' AND created_at>=now()-interval '24 hours'`
      ),
      db.query<{pending:string;failed:string;oldest_pending_seconds:number|null}>(
        `SELECT count(*) FILTER(WHERE status='pending')::text AS pending,
           count(*) FILTER(WHERE status='failed')::text AS failed,
           EXTRACT(EPOCH FROM now()-min(created_at) FILTER(WHERE status='pending'))::int
             AS oldest_pending_seconds
         FROM integration_outbox WHERE consumer_version=2`
      ),
      db.query<{critical:string}>(
        `SELECT count(*)::text AS critical FROM v2_technical_incidents
         WHERE severity='critical' AND created_at>=now()-interval '24 hours'`
      )
    ]);
    return {window:'24h',messages:messages.rows[0],outbox:outbox.rows[0],
      incidents:incidents.rows[0]};
  });

  app.post('/integration/v2/inbound', async (request) => {
    requireWorkflow(request);
    const body = request.body as {events?: unknown};
    if (!Array.isArray(body?.events) || body.events.length < 1 || body.events.length > 100) {
      throw new ApiError(400, 'Se requieren entre 1 y 100 eventos');
    }
    const items = [];
    for (const raw of body.events) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError(400, 'Evento inválido');
      const event = raw as Record<string, unknown>;
      const externalId = text(event.externalId, 200);
      if (event.eventType === 'status') {
        const status=typeof event.status==='string'?event.status:'';
        if (['sent','delivered','read','failed'].includes(status)) {
          await db.query(`UPDATE messages SET delivery_status=$2 WHERE external_id=$1
            AND direction='outbound' AND consumer_version=2
            AND CASE delivery_status
              WHEN 'failed' THEN 4 WHEN 'read' THEN 3
              WHEN 'delivered' THEN 2 WHEN 'sent' THEN 1 ELSE 0 END
              < CASE $2::text
                WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 WHEN 'sent' THEN 1
                WHEN 'failed' THEN 4 ELSE 0 END`,[externalId,status]);
        }
        items.push({externalId, status:'delivery_status_recorded'});
        continue;
      }
      if (event.eventType !== 'message') throw new ApiError(400, 'Tipo de evento inválido');
      const mobile = typeof event.phone === 'string' && event.phone
        ? whatsappRecipient(event.phone) : null;
      const userId = typeof event.userId === 'string' && /^[A-Z]{2}\.[A-Za-z0-9._-]{1,128}$/.test(event.userId)
        ? event.userId : null;
      if (!mobile && !userId) throw new ApiError(400, 'Remitente de WhatsApp inválido');
      const recipient = mobile ?? userId!;
      const messageType = text(event.messageType, 40);
      const allowed = ['text','button','list','flow_response','location'].includes(messageType);
      const content = typeof event.body === 'string' ? event.body.trim().slice(0, 4096) : '';
      const interactiveId = typeof event.interactiveId === 'string'
        ? event.interactiveId.trim().slice(0, 200) : '';
      const name = typeof event.name === 'string' && event.name.trim()
        ? event.name.trim().slice(0, 150) : 'Contacto WhatsApp';
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [recipient]);
        await client.query(
          `INSERT INTO contacts(full_name,phone_e164,whatsapp_user_id) VALUES($1,$2,$3)
           ON CONFLICT DO NOTHING`, [name,mobile,userId]
        );
        const contact = await client.query<{id:string}>(
          `SELECT id FROM contacts WHERE ($1::text IS NOT NULL AND phone_e164=$1)
            OR ($2::text IS NOT NULL AND whatsapp_user_id=$2 AND ($1 IS NULL OR phone_e164 IS NULL OR phone_e164=$1))
           ORDER BY (whatsapp_user_id=$2) DESC NULLS LAST LIMIT 1`,[mobile,userId]);
        if (!contact.rowCount) throw new ApiError(409,'Contacto de WhatsApp no encontrado');
        if (userId && mobile && (await client.query('SELECT 1 FROM contacts WHERE whatsapp_user_id=$1 AND id<>$2',[userId,contact.rows[0]!.id])).rowCount)
          throw new ApiError(409,'Recepción debe validar el cambio de número');
        if (userId) await client.query(
          `UPDATE contacts SET whatsapp_user_id=$2,updated_at=now()
           WHERE id=$1 AND whatsapp_user_id IS DISTINCT FROM $2`,[contact.rows[0]!.id,userId]);
        if (mobile) await client.query(
          `UPDATE contacts SET phone_e164=$2,updated_at=now()
           WHERE id=$1 AND phone_e164 IS NULL`,[contact.rows[0]!.id,mobile]);
        const conversation = await client.query<{id:string;contact_id:string;mode:string}>(
          `INSERT INTO conversations(contact_id)
           SELECT id FROM contacts WHERE id=$1
           ON CONFLICT(contact_id,channel) DO UPDATE SET status='open',updated_at=now()
           RETURNING id,contact_id,mode`, [contact.rows[0]!.id]
        );
        const current = conversation.rows[0]!;
        const inserted = await client.query<{id:string;processing_status:string}>(
          `INSERT INTO messages(conversation_id,external_id,direction,kind,body,metadata,processing_status,consumer_version)
           VALUES($1,$2,'inbound','text',$3,$4,$5,2)
           ON CONFLICT(external_id) DO NOTHING RETURNING id,processing_status`,
          [current.id,externalId,content || interactiveId,
            JSON.stringify({messageType,interactiveId,supported:allowed,point:messageType==="location"?event.point:undefined}),
            current.mode === 'human' ? 'human' : 'unprocessed']
        );
        const previous = inserted.rowCount ? inserted.rows[0]! : (
          await client.query<{id:string;processing_status:string;conversation_id:string}>(
            'SELECT id,processing_status,conversation_id FROM messages WHERE external_id=$1', [externalId]
          )
        ).rows[0]!;
        if (!inserted.rowCount && 'conversation_id' in previous && previous.conversation_id !== current.id) {
          throw new ApiError(409, 'Identificador de mensaje asociado a otra conversación');
        }
        // A changed number must initiate its own WhatsApp conversation after staff verification.
        const verification=inserted.rowCount&&policyUrl()&&current.mode==='bot'?
          (await client.query("SELECT identity_verified_at FROM contacts WHERE id=$1 AND consent_state='verify' FOR UPDATE",
            [current.contact_id])).rows[0]:null;
        if(inserted.rowCount&&await consentInbound(client,current,recipient,previous.id,content,
          messageType==='button'?interactiveId:'')){
          previous.processing_status='processed';
          if((await client.query('SELECT mode FROM conversations WHERE id=$1',[current.id])).rows[0].mode==='human')
            current.mode='human';
        }else if(verification){
          if(verification.identity_verified_at){
            await requestConsent(client,current.contact_id,recipient,previous.id);
            previous.processing_status='processed';
          }else{
            await client.query("UPDATE conversations SET mode='human' WHERE id=$1",[current.id]);
            current.mode='human';
            previous.processing_status='human';
          }
          await client.query('UPDATE messages SET processing_status=$2,processed_at=now() WHERE id=$1',
            [previous.id,previous.processing_status]);
        }
        await client.query('COMMIT');
        items.push({externalId,messageId:previous.id,conversationId:current.id,
          contactId:current.contact_id,mode:current.mode,duplicate:!inserted.rowCount,
          processingStatus:previous.processing_status,supported:allowed});
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    }
    return {items};
  });

  app.post('/integration/v2/messages/claim', async (request) => {
    requireWorkflow(request);
    const limit = (request.body as {limit?:unknown} | undefined)?.limit ?? 20;
    if (!Number.isInteger(limit) || Number(limit)<1 || Number(limit)>100) {
      throw new ApiError(400,'El límite debe estar entre 1 y 100');
    }
    const token = randomUUID();
    const claimed = await db.query(
      `WITH next AS (
         SELECT m.id FROM messages m JOIN conversations v ON v.id=m.conversation_id
         WHERE m.direction='inbound' AND m.consumer_version=2 AND v.mode='bot'
           AND (m.processing_status IN ('unprocessed','failed')
             OR (m.processing_status='processing' AND m.processing_locked_until<now()))
           AND m.processing_attempts<5
           AND NOT EXISTS (
             SELECT 1 FROM messages older WHERE older.conversation_id=m.conversation_id
               AND older.direction='inbound' AND older.consumer_version=2
               AND (older.created_at,older.id)<(m.created_at,m.id)
               AND older.processing_status IN ('unprocessed','failed','processing'))
         ORDER BY m.created_at,m.id FOR UPDATE OF m SKIP LOCKED LIMIT $1
       )
       UPDATE messages m SET processing_status='processing',
         processing_attempts=m.processing_attempts+1,processing_token=$2,
         processing_locked_until=now()+interval '5 minutes'
       FROM next WHERE m.id=next.id
       RETURNING m.id,m.conversation_id,m.body,m.metadata,m.processing_token,m.processing_locked_until`,
      [limit,token]
    );
    return {items:claimed.rows};
  });

  app.post('/integration/v2/messages/:id/complete', async (request) => {
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {claimToken?:unknown;success?:unknown;errorCode?:unknown};
    const claimToken=uuid(body?.claimToken);
    if (typeof body.success!=='boolean') throw new ApiError(400,'success debe ser booleano');
    const status=body.success ? 'processed' : 'failed';
    const errorCode=typeof body.errorCode==='string'
      ? body.errorCode.replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,80) : 'PROCESSING_FAILED';
    const result=await db.query(
      `UPDATE messages SET processing_status=$3,processed_at=CASE WHEN $4 THEN now() ELSE processed_at END,
         processing_error=CASE WHEN $4 THEN NULL ELSE $5 END,
         processing_token=NULL,processing_locked_until=NULL
       WHERE id=$1 AND processing_status='processing' AND processing_token=$2
         AND processing_locked_until>now() RETURNING id`,
      [id,claimToken,status,body.success,errorCode]
    );
    if (!result.rowCount) throw new ApiError(409,'Reclamo vencido o perteneciente a otro consumidor');
    return {success:body.success,status};
  });

  // These routes are dormant until a separately validated V2 dispatcher calls them.
  app.post('/integration/v2/outbox/claim', async (request) => {
    requireWorkflow(request);
    const body = (request.body ?? {}) as {limit?: unknown;kind?: unknown};
    const limit = body.limit === undefined ? 20 : body.limit;
    if (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100) {
      throw new ApiError(400, 'El límite debe estar entre 1 y 100');
    }
    const kind = body.kind === undefined ? null : text(body.kind,80);
    if (kind && !supportedKinds.has(kind)) throw new ApiError(400,'Tipo de evento inválido');
    const token = randomUUID();
    const result = await db.query<ClaimedEvent>(
      `WITH claimable AS (
         SELECT id FROM integration_outbox
         WHERE consumer_version=2 AND attempts < 5 AND ($3::text IS NULL OR kind=$3)
           AND ((status='pending' AND available_at<=now())
             OR (status='failed' AND kind NOT LIKE 'whatsapp.%' AND available_at<=now())
             OR (status='processing' AND kind NOT LIKE 'whatsapp.%' AND locked_until<now()))
           AND (payload->>'afterConfirmation' IS NULL OR EXISTS (
             SELECT 1 FROM integration_outbox confirmation
             WHERE confirmation.dedupe_key=integration_outbox.payload->>'afterConfirmation'
               AND confirmation.status='done' AND confirmation.external_id IS NOT NULL))
           AND (kind <> 'whatsapp.appointment.reminder' OR EXISTS (
             SELECT 1 FROM appointments a
             WHERE a.id::text=integration_outbox.payload->>'appointmentId'
               AND a.status='confirmed'
               AND a.starts_at::text=integration_outbox.payload->>'startsAt'))
           AND (kind NOT IN ('whatsapp.document','whatsapp.result.notice') OR
             ($4::boolean AND EXISTS (SELECT 1 FROM result_notices n
               JOIN contacts c ON c.id=n.contact_id
               JOIN conversations v ON v.contact_id=c.id AND v.mode='bot'
               WHERE n.id::text=integration_outbox.payload->>'noticeId'
                 AND n.consumer_version=2 AND c.identity_verified_at IS NOT NULL
                 AND c.email IS NOT NULL AND communication_allowed(c)
                 AND (integration_outbox.kind='whatsapp.result.notice' AND n.state='pending'
                   OR integration_outbox.kind='whatsapp.document' AND n.state='requested'))))
         ORDER BY priority, created_at FOR UPDATE SKIP LOCKED LIMIT $1
       )
       UPDATE integration_outbox o SET status='processing', attempts=o.attempts+1,
         claim_token=$2, locked_until=now()+interval '5 minutes', updated_at=now()
       FROM claimable WHERE o.id=claimable.id
       RETURNING o.id,o.kind,o.payload,o.attempts,o.claim_token,o.locked_until`,
      [limit, token, kind, process.env.SAINSA_V2_RESULTS_ENABLED==='true'&&
        Boolean(process.env.SAINSA_RESULT_TEMPLATE)]
    );
    return { items: result.rows.map(row => ({
      ...row, supported: supportedKinds.has(row.kind)
    })) };
  });

  app.post('/integration/v2/outbox/:id/complete', async (request) => {
    requireWorkflow(request);
    const id = uuid((request.params as {id: string}).id);
    const body = request.body as {
      claimToken?: unknown; success?: unknown; externalId?: unknown;
      errorCode?: unknown; retryable?: unknown; obsolete?:unknown;
    };
    const claimToken = uuid(body?.claimToken);
    if (typeof body.success !== 'boolean') throw new ApiError(400, 'success debe ser booleano');
    if (body.retryable !== undefined && typeof body.retryable !== 'boolean') {
      throw new ApiError(400, 'retryable debe ser booleano');
    }
    if (body.obsolete !== undefined && typeof body.obsolete !== 'boolean')
      throw new ApiError(400,'obsolete debe ser booleano');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{kind: string; attempts: number; payload:Record<string,unknown>}>(
        `SELECT kind,attempts,payload FROM integration_outbox
         WHERE id=$1 AND status='processing' AND claim_token=$2
           AND locked_until>now() FOR UPDATE`,
        [id, claimToken]
      );
      if (!found.rowCount) throw new ApiError(409, 'Reclamo vencido o perteneciente a otro consumidor');
      const { kind, attempts, payload } = found.rows[0]!;
      if (body.success && !supportedKinds.has(kind)) {
        throw new ApiError(400, 'Tipo de evento desconocido; registrar un fallo controlado');
      }
      const externalId = typeof body.externalId === 'string' && body.externalId.trim()
        ? body.externalId.trim().slice(0, 200) : null;
      if (body.success && kind.startsWith('whatsapp.') && !externalId && body.obsolete!==true) {
        throw new ApiError(400, 'Meta debe devolver un identificador de mensaje');
      }
      if (body.success && kind === 'calendar.upsert' && !externalId && body.obsolete!==true) {
        throw new ApiError(400, 'Calendar debe devolver un identificador de evento');
      }
      if (body.success && kind === 'staff.notification') {
        const conversationId=uuid(payload.conversationId);
        const target=await client.query(
          "SELECT id FROM conversations WHERE id=$1 AND mode='human'",[conversationId]
        );
        if (!target.rowCount) throw new ApiError(409,'La transferencia ya no está activa');
      }
      const retryable = !body.success && body.retryable === true &&
        supportedKinds.has(kind) && !kind.startsWith('whatsapp.') && attempts < 5;
      const status = body.success ? 'done' : 'failed';
      const delay = Math.min(1800, 30 * 2 ** Math.max(0, attempts - 1));
      const errorCode = !body.success && typeof body.errorCode === 'string'
        ? body.errorCode.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80)
        : body.success ? null : 'INTEGRATION_FAILED';
      await client.query(
        `UPDATE integration_outbox SET status=$3, external_id=COALESCE($4,external_id),
           last_error=$5, available_at=CASE
             WHEN $6 THEN now()+make_interval(secs=>$7)
             WHEN $3='failed' THEN 'infinity'::timestamptz
             ELSE available_at END,
           locked_until=NULL, claim_token=NULL, updated_at=now()
         WHERE id=$1 AND claim_token=$2`,
        [id, claimToken, status, externalId, errorCode, retryable, delay]
      );
      if (kind.startsWith('calendar.') && payload.appointmentId && body.obsolete!==true) {
        const appointmentId=uuid(payload.appointmentId);
        if (body.success && kind==='calendar.delete') {
          await client.query(`DELETE FROM v2_calendar_mappings WHERE appointment_id=$1`,[appointmentId]);
          await client.query(`UPDATE appointments SET sync_state='synced',calendar_event_id=NULL
            WHERE id=$1`,[appointmentId]);
        } else if (body.success && kind==='calendar.upsert') {
          const calendarId=typeof payload.calendarId==='string'?payload.calendarId:null;
          const appointment=await client.query<{kind:string;updated_at:Date}>(
            `SELECT kind,updated_at FROM appointments WHERE id=$1`,[appointmentId]);
          if (appointment.rowCount) {
            const configured=appointment.rows[0]!.kind==='domicilio'
              ? process.env.SAINSA_CALENDAR_HOME_ID : process.env.SAINSA_CALENDAR_ONSITE_ID;
            const target=calendarId??configured;
            if (target) await client.query(`INSERT INTO v2_calendar_mappings
              (appointment_id,calendar_id,event_id,appointment_version) VALUES($1,$2,$3,$4)
              ON CONFLICT(appointment_id) DO UPDATE SET calendar_id=excluded.calendar_id,
              event_id=excluded.event_id,appointment_version=excluded.appointment_version,
              synced_at=now()`,[appointmentId,target,externalId,appointment.rows[0]!.updated_at]);
            await client.query(`UPDATE appointments SET sync_state='synced',calendar_event_id=$2
              WHERE id=$1`,[appointmentId,externalId]);
          }
        } else if (!body.success) await client.query(`UPDATE appointments SET sync_state='failed'
          WHERE id=$1`,[appointmentId]);
      }
      if(kind==='whatsapp.text'&&payload.staffId){
        const sent=body.success&&body.obsolete!==true;
        await client.query(`UPDATE messages SET delivery_status=$2,external_id=$3
          WHERE id=$1 AND conversation_id=$4 AND direction='outbound' AND delivery_status='queued'
          AND metadata->>'staffId'=$5`,[payload.messageId,sent?'sent':'failed',sent?externalId:null,
          payload.conversationId,payload.staffId]);
      }else if (body.success && kind.startsWith('whatsapp.') && body.obsolete!==true) {
        const to=typeof payload.to==='string'?payload.to:null;
        if (to) {
          const conversation=await client.query<{id:string}>(`SELECT v.id FROM conversations v
            JOIN contacts c ON c.id=v.contact_id WHERE (c.phone_e164=$1 OR c.whatsapp_user_id=$1)`,[to]);
          if (conversation.rowCount) await client.query(`INSERT INTO messages
            (conversation_id,external_id,direction,body,kind,delivery_status,metadata,consumer_version)
            VALUES($1,$2,'outbound',$3,$4,'sent',$5,2) ON CONFLICT(external_id) DO NOTHING`,
            [conversation.rows[0]!.id,externalId,
              kind==='whatsapp.document'?'PDF protegido enviado':
              (typeof payload.text==='string'?payload.text:kind),
              kind==='whatsapp.document'?'document':'text',JSON.stringify({outboxId:id})]);
        }
        if (kind==='whatsapp.result.notice'&&payload.noticeId) await client.query(
          `UPDATE result_notices SET state='notified',notified_at=now() WHERE id=$1 AND state='pending'`,
          [uuid(payload.noticeId)]);
        if (kind==='whatsapp.document'&&payload.noticeId) {
          const noticeId=uuid(payload.noticeId);
          const remaining=await client.query<{count:string}>(`SELECT count(*)::text AS count
            FROM integration_outbox WHERE consumer_version=2 AND kind='whatsapp.document'
              AND payload->>'noticeId'=$1 AND status<>'done'`,[noticeId]);
          if (Number(remaining.rows[0]!.count)===0) await client.query(
            `UPDATE result_notices SET state='sent',sent_at=now() WHERE id=$1`,[noticeId]);
        }
      }
      if (!body.success&&kind==='whatsapp.document'&&payload.noticeId) await client.query(
        `UPDATE result_notices SET state='failed' WHERE id=$1`,[uuid(payload.noticeId)]);
      await client.query('COMMIT');
      return { success: body.success, status, retryable };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
};
