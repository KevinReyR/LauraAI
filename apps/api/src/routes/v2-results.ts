import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireStaff, requireWorkflow, uuid } from '../security.js';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {config} from '../config.js';

const enabled=()=>process.env.SAINSA_V2_RESULTS_ENABLED==='true'&&
  Boolean(process.env.SAINSA_RESULT_TEMPLATE);
export const v2ResultRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/files/:id',async(request,reply)=>{
    requireWorkflow(request);
    if(!enabled()) throw new ApiError(409,'La entrega V2 de resultados no está habilitada');
    const id=uuid((request.params as {id:string}).id);
    const query=request.query as {eventId?:unknown;claimToken?:unknown};
    const eventId=uuid(query.eventId),claimToken=uuid(query.claimToken);
    const found=await db.query<{storage_key:string;original_name:string}>(
      `SELECT f.storage_key,f.original_name FROM result_files f
       JOIN result_notice_files nf ON nf.file_id=f.id
       JOIN result_notices n ON n.id=nf.notice_id AND n.contact_id=f.contact_id
       JOIN contacts c ON c.id=n.contact_id
       JOIN conversations v ON v.contact_id=c.id AND v.mode='bot'
       JOIN integration_outbox o ON o.id=$2 AND o.consumer_version=2
         AND o.kind='whatsapp.document' AND o.status='processing'
         AND o.claim_token=$3 AND o.locked_until>now()
       WHERE f.id=$1 AND f.protected_confirmed=true AND c.phone_e164 IS NOT NULL
         AND o.payload->>'fileId'=f.id::text
         AND o.payload->>'noticeId'=n.id::text
         AND o.payload->>'to'=c.phone_e164
         AND n.consumer_version=2 AND n.state='requested'
         AND n.requested_at IS NOT NULL
         AND c.identity_verified_at IS NOT NULL AND c.email IS NOT NULL
         AND communication_allowed(c)`,
      [id,eventId,claimToken]);
    const file=found.rows[0];
    if(!file) throw new ApiError(404,'Resultado V2 no autorizado');
    await db.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
      VALUES(NULL,'result.integration.v2.read','result_file',$1,$2)`,
      [id,JSON.stringify({eventId})]);
    reply.header('Cache-Control','private, no-store');
    reply.header('Content-Disposition',
      `attachment; filename="${file.original_name.replace(/["\\]/g,'_')}"`);
    return reply.type('application/pdf').send(createReadStream(join(config.dataDir,file.storage_key)));
  });

  app.post('/v2/results/notices',async (request,reply)=>{
    const actor=await requireStaff(request,['recepcion','auxiliar']);
    if (!enabled()) throw new ApiError(409,'La entrega V2 de resultados no está habilitada');
    const body=request.body as {contactId?:unknown;fileIds?:unknown};
    const contactId=uuid(body?.contactId);
    if (!Array.isArray(body.fileIds)||body.fileIds.length<1||body.fileIds.length>10)
      throw new ApiError(400,'Selecciona entre 1 y 10 PDF');
    const ids=[...new Set(body.fileIds.map(uuid))];
    if (ids.length!==body.fileIds.length) throw new ApiError(400,'PDF duplicado');
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const contact=await client.query<{phone_e164:string}>(`SELECT phone_e164 FROM contacts
        WHERE id=$1 AND phone_e164 IS NOT NULL AND identity_verified_at IS NOT NULL AND email IS NOT NULL
          AND communication_allowed(contacts)
        FOR UPDATE`,[contactId]);
      if (!contact.rowCount) throw new ApiError(409,'Falta validar identidad, celular, correo o autorización vigente');
      await client.query(`INSERT INTO conversations(contact_id) VALUES($1)
        ON CONFLICT(contact_id,channel) DO NOTHING`,[contactId]);
      const files=await client.query(`SELECT id FROM result_files WHERE contact_id=$1 AND id=ANY($2::uuid[])
        AND protected_confirmed=true`,[contactId,ids]);
      if (files.rowCount!==ids.length) throw new ApiError(409,'PDF no autorizado o sin protección confirmada');
      const notice=await client.query<{id:string}>(`INSERT INTO result_notices(contact_id,created_by,consumer_version)
        VALUES($1,$2,2) RETURNING id`,[contactId,actor.id]);
      const noticeId=notice.rows[0]!.id;
      for (const fileId of ids) await client.query(`INSERT INTO result_notice_files(notice_id,file_id)
        VALUES($1,$2)`,[noticeId,fileId]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
        VALUES('whatsapp.result.notice',$1,$2,2,30)`,[
        `v2-result-notice:${noticeId}`,JSON.stringify({noticeId,to:contact.rows[0]!.phone_e164})]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'result.notice.v2.create','result_notice',$2,$3)`,
        [actor.id,noticeId,JSON.stringify({fileCount:ids.length})]);
      await client.query('COMMIT');
      return reply.code(201).send({id:noticeId,state:'pending'});
    } catch(error) {await client.query('ROLLBACK');throw error;}
    finally {client.release();}
  });

  app.post('/integration/v2/results/notices/request',async request=>{
    requireWorkflow(request);
    if (!enabled()) throw new ApiError(409,'La entrega V2 de resultados no está habilitada');
    const body=request.body as {conversationId?:unknown;messageId?:unknown};
    const conversationId=uuid(body?.conversationId),messageId=uuid(body?.messageId);
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const incoming=await client.query<{contact_id:string;phone_e164:string}>(
        `SELECT v.contact_id,c.phone_e164 FROM messages m JOIN conversations v ON v.id=m.conversation_id
         JOIN contacts c ON c.id=v.contact_id WHERE m.id=$1 AND v.id=$2 AND v.mode='bot'
         AND m.direction='inbound' AND m.consumer_version=2
         AND COALESCE(m.metadata->>'interactiveId','') NOT LIKE 'consent:%'
         AND lower(trim(m.body)) IN ('si','sí','enviar','quiero mis resultados','recibir resultados','envíamelos','enviamelos','envíalos','envialos') AND c.phone_e164 IS NOT NULL
         AND c.identity_verified_at IS NOT NULL
         AND c.email IS NOT NULL AND communication_allowed(c)
         FOR UPDATE OF v`,[messageId,conversationId]);
      if (!incoming.rowCount) throw new ApiError(409,'Identidad, autorización o conversación no disponible');
      const notice=await client.query<{id:string}>(`SELECT id FROM result_notices
        WHERE contact_id=$1 AND consumer_version=2 AND state='notified'
          AND notified_at>now()-interval '7 days' AND notified_at<(SELECT created_at FROM messages WHERE id=$2) ORDER BY notified_at DESC LIMIT 1 FOR UPDATE`,
        [incoming.rows[0]!.contact_id,messageId]);
      if (!notice.rowCount) {
        await client.query('COMMIT');
        return {requested:false,reason:'NO_NOTIFIED_RESULT'};
      }
      const noticeId=notice.rows[0]!.id;
      const files=await client.query<{file_id:string}>(`SELECT nf.file_id FROM result_notice_files nf
        JOIN result_files f ON f.id=nf.file_id WHERE nf.notice_id=$1 AND f.contact_id=$2
        AND f.protected_confirmed=true ORDER BY nf.file_id`,[noticeId,incoming.rows[0]!.contact_id]);
      if (!files.rowCount) throw new ApiError(409,'El aviso no tiene PDF autorizados');
      await client.query(`UPDATE result_notices SET state='requested',requested_at=now() WHERE id=$1`,[noticeId]);
      for (const file of files.rows) await client.query(`INSERT INTO integration_outbox
        (kind,dedupe_key,payload,consumer_version,priority) VALUES('whatsapp.document',$1,$2,2,25)
        ON CONFLICT(dedupe_key) DO NOTHING`,[`v2-result-document:${noticeId}:${file.file_id}`,
        JSON.stringify({noticeId,fileId:file.file_id,to:incoming.rows[0]!.phone_e164})]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES(NULL,'result.notice.v2.request','result_notice',$1,$2)`,
        [noticeId,JSON.stringify({messageId,fileCount:files.rowCount})]);
      await client.query('COMMIT');
      return {requested:true,noticeId,fileCount:files.rowCount};
    } catch(error) {await client.query('ROLLBACK');throw error;}
    finally {client.release();}
  });
};
