import type { FastifyPluginAsync } from 'fastify';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { ApiError, requireWorkflow, uuid } from '../security.js';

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
  // These routes are dormant until a separately validated V2 dispatcher calls them.
  app.post('/integration/v2/outbox/claim', async (request) => {
    requireWorkflow(request);
    const body = (request.body ?? {}) as {limit?: unknown};
    const limit = body.limit === undefined ? 20 : body.limit;
    if (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100) {
      throw new ApiError(400, 'El límite debe estar entre 1 y 100');
    }
    const token = randomUUID();
    const result = await db.query<ClaimedEvent>(
      `WITH claimable AS (
         SELECT id FROM integration_outbox
         WHERE attempts < 5
           AND ((status='pending' AND available_at<=now())
             OR (status='failed' AND kind NOT LIKE 'whatsapp.%' AND available_at<=now())
             OR (status='processing' AND kind NOT LIKE 'whatsapp.%' AND locked_until<now()))
           AND (kind <> 'whatsapp.appointment.reminder' OR EXISTS (
             SELECT 1 FROM appointments a
             WHERE a.id::text=integration_outbox.payload->>'appointmentId'
               AND a.status='confirmed'
               AND a.starts_at::text=integration_outbox.payload->>'startsAt'))
         ORDER BY priority, created_at FOR UPDATE SKIP LOCKED LIMIT $1
       )
       UPDATE integration_outbox o SET status='processing', attempts=o.attempts+1,
         claim_token=$2, locked_until=now()+interval '5 minutes', updated_at=now()
       FROM claimable WHERE o.id=claimable.id
       RETURNING o.id,o.kind,o.payload,o.attempts,o.claim_token,o.locked_until`,
      [limit, token]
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
      errorCode?: unknown; retryable?: unknown;
    };
    const claimToken = uuid(body?.claimToken);
    if (typeof body.success !== 'boolean') throw new ApiError(400, 'success debe ser booleano');
    if (body.retryable !== undefined && typeof body.retryable !== 'boolean') {
      throw new ApiError(400, 'retryable debe ser booleano');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{kind: string; attempts: number}>(
        `SELECT kind,attempts FROM integration_outbox
         WHERE id=$1 AND status='processing' AND claim_token=$2
           AND locked_until>now() FOR UPDATE`,
        [id, claimToken]
      );
      if (!found.rowCount) throw new ApiError(409, 'Reclamo vencido o perteneciente a otro consumidor');
      const { kind, attempts } = found.rows[0]!;
      if (body.success && !supportedKinds.has(kind)) {
        throw new ApiError(400, 'Tipo de evento desconocido; registrar un fallo controlado');
      }
      const externalId = typeof body.externalId === 'string' && body.externalId.trim()
        ? body.externalId.trim().slice(0, 200) : null;
      if (body.success && kind.startsWith('whatsapp.') && !externalId) {
        throw new ApiError(400, 'Meta debe devolver un identificador de mensaje');
      }
      if (body.success && kind === 'calendar.upsert' && !externalId) {
        throw new ApiError(400, 'Calendar debe devolver un identificador de evento');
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
      await client.query('COMMIT');
      return { success: body.success, status, retryable };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
};
