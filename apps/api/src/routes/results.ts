import type { FastifyPluginAsync } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { db, audit } from '../db.js';
import { config } from '../config.js';
import { ApiError, requireStaff, uuid } from '../security.js';

const resultRoles = ['recepcion','auxiliar'] as const;

export const resultRoutes: FastifyPluginAsync = async (app) => {
  app.get('/results/files', async (request) => {
    await requireStaff(request, [...resultRoles]);
    const contactId = (request.query as {contactId?:string}).contactId;
    if (!contactId) throw new ApiError(400, 'Selecciona un contacto');
    const rows = await db.query(
      'SELECT id,contact_id,original_name,bytes,created_at FROM result_files WHERE contact_id=$1 ORDER BY created_at DESC',
      [uuid(contactId)]
    );
    return { items: rows.rows };
  });

  app.post('/results/files', async (request, reply) => {
    const actor = await requireStaff(request, [...resultRoles]);
    const query = request.query as {contactId?:string;protectedConfirmed?:string};
    const contactId = uuid(query.contactId);
    if (query.protectedConfirmed !== 'true') {
      throw new ApiError(400, 'Confirma que SAINSA protegió el PDF con contraseña');
    }
    const contact = await db.query('SELECT identity_verified_at FROM contacts WHERE id=$1', [contactId]);
    if (!contact.rowCount || !contact.rows[0].identity_verified_at) {
      throw new ApiError(409, 'Primero confirma celular, correo e identidad del paciente');
    }
    const part = await request.file();
    if (!part || part.mimetype !== 'application/pdf') throw new ApiError(400, 'Carga un archivo PDF');
    const id = randomUUID();
    const temp = join(config.dataDir, `${id}.upload`);
    const final = join(config.dataDir, `${id}.pdf`);
    const name = part.filename.replace(/[\\/\r\n]/g, '_').slice(0, 180) || 'resultado.pdf';
    try {
      await pipeline(part.file, createWriteStream(temp, { flags: 'wx' }));
      if (part.file.truncated) throw new ApiError(413, 'El PDF excede 20 MB');
      const handle = await open(temp, 'r');
      const stat = await handle.stat();
      const head = Buffer.alloc(5);
      await handle.read(head, 0, 5, 0);
      await handle.close();
      if (head.toString() !== '%PDF-' || stat.size < 100) throw new ApiError(400, 'Archivo PDF inválido');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(temp)) hash.update(chunk as Buffer);
      await rename(temp, final);
      try {
        await db.query(
          `INSERT INTO result_files (id,contact_id,original_name,storage_key,sha256,bytes,uploaded_by,protected_confirmed)
           VALUES ($1,$2,$3,$4,$5,$6,$7,true)`,
          [id, contactId, name, `${id}.pdf`, hash.digest('hex'), stat.size, actor.id]
        );
      } catch (error) {
        await unlink(final).catch(() => {});
        throw error;
      }
      await audit(actor.id, 'result.upload', 'result_file', id, { contactId, bytes: stat.size, protectedConfirmed: true });
      return reply.code(201).send({ id, originalName: name, bytes: stat.size });
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  });

  app.get('/results/files/:id/open', async (request, reply) => {
    const actor = await requireStaff(request, [...resultRoles]);
    const id = uuid((request.params as {id:string}).id);
    const found = await db.query<{storage_key:string;original_name:string}>(
      'SELECT storage_key,original_name FROM result_files WHERE id=$1', [id]
    );
    const file = found.rows[0];
    if (!file) throw new ApiError(404, 'Resultado no encontrado');
    await audit(actor.id, 'result.open', 'result_file', id);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Disposition', `inline; filename="${file.original_name.replace(/["\\]/g, '_')}"`);
    return reply.type('application/pdf').send(createReadStream(join(config.dataDir, file.storage_key)));
  });

  app.get('/results/notices', async (request) => {
    await requireStaff(request, [...resultRoles]);
    const rows = await db.query(
      `SELECT n.id,n.contact_id,n.state,n.notified_at,n.requested_at,n.sent_at,n.created_at,
       c.full_name,c.phone_e164,count(f.file_id)::int AS file_count
       FROM result_notices n JOIN contacts c ON c.id=n.contact_id
       JOIN result_notice_files f ON f.notice_id=n.id
       GROUP BY n.id,c.id ORDER BY n.created_at DESC LIMIT 100`
    );
    return { items: rows.rows };
  });

  app.post('/results/notices', async (request, reply) => {
    const actor = await requireStaff(request, [...resultRoles]);
    const body = request.body as {contactId?:string;fileIds?:string[]};
    const contactId = uuid(body.contactId);
    const fileIds = body.fileIds;
    if (!Array.isArray(fileIds) || fileIds.length < 1 || fileIds.length > 10) {
      throw new ApiError(400, 'Selecciona entre 1 y 10 PDF');
    }
    const ids = [...new Set(fileIds.map(uuid))];
    if (ids.length !== fileIds.length) throw new ApiError(400, 'Hay archivos duplicados');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const contact = await client.query<{phone_e164:string}>(
        `SELECT phone_e164 FROM contacts WHERE id=$1 AND identity_verified_at IS NOT NULL
         AND consent_verified_at IS NOT NULL FOR UPDATE`, [contactId]
      );
      if (!contact.rowCount) throw new ApiError(409, 'Falta validar identidad o autorización de WhatsApp');
      const files = await client.query<{id:string}>(
        'SELECT id FROM result_files WHERE contact_id=$1 AND id=ANY($2::uuid[])', [contactId, ids]
      );
      if (files.rowCount !== ids.length) throw new ApiError(409, 'Uno o más PDF no pertenecen al paciente');
      const notice = await client.query<{id:string}>(
        'INSERT INTO result_notices (contact_id,created_by) VALUES ($1,$2) RETURNING id',
        [contactId, actor.id]
      );
      const noticeId = notice.rows[0]!.id;
      for (const id of ids) {
        await client.query('INSERT INTO result_notice_files (notice_id,file_id) VALUES ($1,$2)', [noticeId, id]);
      }
      await client.query(
        "INSERT INTO integration_outbox (kind,dedupe_key,payload) VALUES ('whatsapp.result.notice',$1,$2)",
        [`result-notice:${noticeId}`, JSON.stringify({ noticeId, to: contact.rows[0]!.phone_e164 })]
      );
      await client.query('COMMIT');
      await audit(actor.id, 'result.notice.create', 'result_notice', noticeId, { contactId, count: ids.length });
      return reply.code(201).send({ id: noticeId });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
};

