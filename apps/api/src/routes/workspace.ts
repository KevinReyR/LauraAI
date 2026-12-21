import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireStaff, uuid } from '../security.js';

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
function day(value: unknown): string {
  if (typeof value !== 'string' || !dayPattern.test(value) ||
      Number.isNaN(Date.parse(`${value}T12:00:00Z`)) ||
      new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value)
    throw new ApiError(400, 'Fecha inválida');
  return value;
}

type DirectoryRow = {
  id: string; full_name: string; phone_e164: string | null; email: string | null;
  identity_verified_at: string | null; consent_form_date: string | null;
  representation_required:boolean; representative_verified_at:string|null; consent_state:string; allowed:boolean; consent_verified_at: string | null; tags: string[]; notes: string | null;
  updated_at: string; appointment_soon: boolean; request_active: boolean;
  human_active: boolean; result_pending: boolean; result_failed: boolean;
  last_interaction: string | null;
};
const resultRoles = new Set(['recepcion', 'auxiliar']);
function automaticTags(row: DirectoryRow, resultVisible: boolean): string[] {
  const tags: string[] = [];
  if (row.human_active) tags.push('Atención humana');
  if (row.request_active) tags.push('Solicitud en curso');
  if (row.appointment_soon) tags.push('Cita próxima');
  if (resultVisible && row.result_failed) tags.push('Entrega fallida');
  else if (resultVisible && row.result_pending) tags.push('Resultado por entregar');
  if (!row.allowed) tags.push(({declined:'No autorizado',revoking:'Revocación en trámite',
    revoked:'Revocado',verify:'Validar nuevo número'} as Record<string,string>)[row.consent_state]??'Autorización pendiente');
  return tags;
}

export const workspaceRoutes: FastifyPluginAsync = async app => {
  app.get('/agenda/calendar', async request => {
    const actor = await requireStaff(request, ['administracion', 'recepcion', 'auxiliar']);
    const q = request.query as Record<string, unknown>;
    const from = day(q.from), to = day(q.to);
    const span = (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000;
    if (span < 1 || span > 42) throw new ApiError(400, 'Consulta entre 1 y 42 días');
    const kind = q.kind === undefined ? 'all' : q.kind;
    if (!['all', 'sede', 'domicilio'].includes(String(kind))) throw new ApiError(400, 'Modalidad inválida');
    const includeCancelled = q.includeCancelled === 'true';
    const params = [from, to, kind, includeCancelled, actor.role === 'auxiliar' ? actor.id : null];
    const bounds = `a.starts_at < ($2::date AT TIME ZONE 'America/Bogota')
      AND a.ends_at > ($1::date AT TIME ZONE 'America/Bogota')`;
    const appointments = await db.query(`SELECT a.id,a.contact_id,a.starts_at,a.ends_at,
      a.status,a.sync_state,a.kind,a.v2_home_visit_id,c.full_name,NOT communication_allowed(c) AS blocked,
      COALESCE((SELECT string_agg(s2.name, ', ' ORDER BY s2.name)
        FROM v2_appointment_items i JOIN services s2 ON s2.id=i.service_id
        WHERE i.appointment_id=a.id),s.name) AS service_name,l.name AS location_name
      FROM appointments a JOIN contacts c ON c.id=a.contact_id
      LEFT JOIN services s ON s.id=a.service_id LEFT JOIN locations l ON l.id=a.location_id
      WHERE ${bounds} AND a.v2_home_visit_id IS NULL
        AND ($3::text='all' OR a.kind=$3::text) AND ($4::boolean OR a.status='confirmed')
      ORDER BY a.starts_at,a.id LIMIT 1000`, params.slice(0, 4));
    const visits = kind === 'sede' ? { rows: [] as Record<string, unknown>[] } : await db.query(`
      SELECT h.id,h.starts_at,h.ends_at,h.status,h.address,h.assigned_to,
        bool_or(NOT communication_allowed(c)) AS blocked,u.display_name AS assigned_name,count(m.contact_id)::int AS patient_count,
        COALESCE(array_agg(c.full_name ORDER BY c.full_name) FILTER (WHERE c.id IS NOT NULL),'{}') AS patient_names,
        COALESCE(array_agg(c.id ORDER BY c.full_name) FILTER (WHERE c.id IS NOT NULL),'{}') AS contact_ids,
        CASE WHEN bool_or(a.sync_state='failed') THEN 'failed'
          WHEN bool_and(a.sync_state='synced') THEN 'synced' ELSE 'pending' END AS sync_state
      FROM v2_home_visits h LEFT JOIN staff_users u ON u.id=h.assigned_to
      LEFT JOIN v2_home_visit_members m ON m.visit_id=h.id
      LEFT JOIN appointments a ON a.id=m.appointment_id
      LEFT JOIN contacts c ON c.id=m.contact_id
      WHERE h.starts_at < ($2::date AT TIME ZONE 'America/Bogota')
        AND h.ends_at > ($1::date AT TIME ZONE 'America/Bogota')
        AND ($3::boolean OR h.status='confirmed')
        AND ($4::uuid IS NULL OR h.assigned_to=$4)
      GROUP BY h.id,u.display_name ORDER BY h.starts_at,h.id LIMIT 1000`,
      [from, to, includeCancelled, actor.role === 'auxiliar' ? actor.id : null]);
    return { items: [
      ...appointments.rows.map(row => ({ ...row, event_type: 'appointment' })),
      ...visits.rows.map(row => ({ ...row, kind: 'domicilio', event_type: 'home_visit' }))
    ].sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at))) };
  });

  app.get('/contact-directory', async request => {
    const actor = await requireStaff(request, ['administracion', 'recepcion', 'auxiliar']);
    const q = request.query as { q?: string; page?: string; tag?: string };
    const page = Number(q.page ?? '1');
    if (!Number.isInteger(page) || page < 1 || page > 10000) throw new ApiError(400, 'Página inválida');
    const query = (q.q ?? '').trim().slice(0, 100);
    const tag = q.tag ?? '';
    if (tag.length > 80) throw new ApiError(400, 'Filtro inválido');
    const visibleResults = resultRoles.has(actor.role);
    const rows = await db.query<DirectoryRow & { total: number }>(`
      WITH candidates AS (SELECT c.id,c.full_name,c.phone_e164,c.email,
        communication_allowed(c) AS allowed,c.representation_required,c.representative_verified_at,c.consent_state,c.identity_verified_at,c.consent_form_date,c.consent_verified_at,c.tags,c.notes,c.updated_at,
        EXISTS(SELECT 1 FROM appointments a WHERE a.contact_id=c.id
          AND a.status='confirmed' AND a.starts_at>=now()
          AND a.starts_at<now()+interval '30 days') AS appointment_soon,
        EXISTS(SELECT 1 FROM conversations v JOIN conversation_state s ON s.conversation_id=v.id
          WHERE v.contact_id=c.id AND v.mode='bot' AND v.status='open'
          AND s.conversation_stage<>'idle' AND s.last_interaction>now()-interval '72 hours') AS request_active,
        EXISTS(SELECT 1 FROM conversations v WHERE v.contact_id=c.id
          AND v.mode='human' AND v.status='open') AS human_active,
        (SELECT n.state IN ('pending','notified','requested') FROM result_notices n
          WHERE n.contact_id=c.id ORDER BY n.created_at DESC,n.id DESC LIMIT 1) AS result_pending,
        (SELECT n.state='failed' FROM result_notices n
          WHERE n.contact_id=c.id ORDER BY n.created_at DESC,n.id DESC LIMIT 1) AS result_failed,
        (SELECT max(m.created_at) FROM conversations v JOIN messages m ON m.conversation_id=v.id
          WHERE v.contact_id=c.id) AS last_interaction
        FROM contacts c WHERE ($1='' OR c.full_name ILIKE '%'||$1||'%'
          OR c.phone_e164 ILIKE '%'||$1||'%')),
      filtered AS (SELECT * FROM candidates WHERE $2='' OR $2=ANY(tags)
        OR ($2='Cita próxima' AND appointment_soon)
        OR ($2='Solicitud en curso' AND request_active)
        OR ($2='Atención humana' AND human_active)
        OR ($2='Resultado por entregar' AND $4::boolean AND result_pending AND NOT result_failed)
        OR ($2='Entrega fallida' AND $4::boolean AND result_failed)
        OR ($2='Revocación en trámite' AND consent_state='revoking')
        OR ($2='Autorización pendiente' AND NOT allowed AND consent_state IN ('pending','legacy')))
      SELECT *, count(*) OVER()::int AS total FROM filtered
      ORDER BY COALESCE(last_interaction,updated_at) DESC,id LIMIT 50 OFFSET $3`,
      [query, tag, (page - 1) * 50, visibleResults]);
    return { items: rows.rows.map(row => ({
      id: row.id, full_name: row.full_name, phone_e164: row.phone_e164,
      email: row.email, identity_verified_at: row.identity_verified_at,
      representation_required:row.representation_required,representative_verified_at:row.representative_verified_at,
      consent_state:row.consent_state, allowed:row.allowed, consent_form_date: row.consent_form_date, consent_verified_at: row.consent_verified_at,
      tags: row.tags, notes: row.notes, updated_at: row.updated_at,
      last_interaction: row.last_interaction,
      automatic_tags: automaticTags(row, visibleResults)
    })), total: rows.rows[0]?.total ?? 0, page, pageSize: 50 };
  });

  app.get('/contacts/:id/overview', async request => {
    const actor = await requireStaff(request, ['administracion', 'recepcion', 'auxiliar']);
    const id = uuid((request.params as { id: string }).id);
    const contact = await db.query('SELECT id FROM contacts WHERE id=$1', [id]);
    if (!contact.rowCount) throw new ApiError(404, 'Contacto no encontrado');
    const [conversation, quote, appointment, events] = await Promise.all([
      db.query(`SELECT v.id,v.mode,v.status,v.updated_at,
        s.last_topic->>'label' AS last_topic_label,s.last_interaction,
        (SELECT count(*)::int FROM messages m WHERE m.conversation_id=v.id
          AND m.direction='inbound') AS inbound_count
        FROM conversations v LEFT JOIN conversation_state s ON s.conversation_id=v.id
        WHERE v.contact_id=$1 ORDER BY v.updated_at DESC LIMIT 1`, [id]),
      db.query(`SELECT id,status,modality,created_at,expires_at FROM v2_quotes
        WHERE contact_id=$1 ORDER BY created_at DESC LIMIT 1`, [id]),
      db.query(`SELECT a.id,a.kind,a.starts_at,a.status,
        COALESCE((SELECT string_agg(s2.name, ', ' ORDER BY s2.name)
          FROM v2_appointment_items i JOIN services s2 ON s2.id=i.service_id
          WHERE i.appointment_id=a.id),s.name) AS service_name
        FROM appointments a LEFT JOIN services s ON s.id=a.service_id
        WHERE a.contact_id=$1 AND a.status='confirmed' AND a.starts_at>=now()
        ORDER BY a.starts_at LIMIT 1`, [id]),
      db.query(`SELECT kind,at,detail FROM (
        SELECT 'cita' AS kind,a.updated_at AS at,
          jsonb_build_object('status',a.status,'modality',a.kind) AS detail
          FROM appointments a WHERE a.contact_id=$1
        UNION ALL SELECT 'cotización',q.created_at,
          jsonb_build_object('status',q.status,'modality',q.modality)
          FROM v2_quotes q WHERE q.contact_id=$1
        UNION ALL SELECT 'conversación',v.updated_at,
          jsonb_build_object('mode',v.mode,'status',v.status)
          FROM conversations v WHERE v.contact_id=$1
      ) x ORDER BY at DESC LIMIT 20`, [id])
    ]);
    const notices = resultRoles.has(actor.role)
      ? await db.query(`SELECT state,created_at FROM result_notices WHERE contact_id=$1
          ORDER BY created_at DESC LIMIT 10`, [id]) : { rows: [] as Record<string, unknown>[] };
    const timeline = [...events.rows, ...notices.rows.map(row => ({
      kind: 'aviso de resultado', at: row.created_at, detail: { status: row.state }
    }))].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20);
    const history=await db.query(`SELECT h.state,h.channel,h.version,h.recorded_at,h.recipient,h.prompt,u.display_name
      FROM consent_history h LEFT JOIN staff_users u ON u.id=h.actor
      WHERE h.contact_id=$1 ORDER BY h.id DESC LIMIT 100`,[id]);
    return { contactId:id, history:history.rows,conversation: conversation.rows[0] ?? null, quote: quote.rows[0] ?? null,
      nextAppointment: appointment.rows[0] ?? null, timeline };
  });
};
