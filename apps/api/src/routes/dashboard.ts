import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireStaff } from '../security.js';

const day = (value: string, offset: number) => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const start = `( $1::date AT TIME ZONE 'America/Bogota' )`;
const end = `( $2::date AT TIME ZONE 'America/Bogota' )`;

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/dashboard', async (request) => {
    await requireStaff(request, ['administracion', 'recepcion', 'gerencia', 'auxiliar']);
    const rawDays = (request.query as { days?: string }).days ?? '7';
    if (rawDays !== '7' && rawDays !== '30') throw new ApiError(400, 'Período inválido');
    const days = Number(rawDays);
    const todayResult = await db.query<{ today: string }>(
      `SELECT to_char(now() AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS today`
    );
    const today = todayResult.rows[0]!.today;
    const from = day(today, 1 - days);
    const until = day(today, 1);
    const params = [from, until];

    const [summary, daily, response, upcoming, exams] = await Promise.all([
      db.query<{ conversations: number; new_patients: number; appointments: number;
        converted_patients: number; bot: number; human: number; pending_sync: number }>(`
        WITH active_contacts AS (
          SELECT DISTINCT v.contact_id, v.id AS conversation_id, v.mode, v.status
          FROM messages m JOIN conversations v ON v.id=m.conversation_id
          WHERE m.direction='inbound' AND m.created_at>=${start} AND m.created_at<${end}
        )
        SELECT
          (SELECT count(*)::int FROM active_contacts) AS conversations,
          (SELECT count(*)::int FROM contacts c WHERE c.created_at>=${start}
            AND c.created_at<${end}) AS new_patients,
          (SELECT count(*)::int FROM appointments a WHERE a.status='confirmed'
            AND a.created_at>=${start} AND a.created_at<${end}) AS appointments,
          (SELECT count(*)::int FROM active_contacts ac WHERE EXISTS (
            SELECT 1 FROM appointments a WHERE a.contact_id=ac.contact_id
              AND a.status='confirmed' AND a.created_at>=${start}
              AND a.created_at<${end})) AS converted_patients,
          (SELECT count(*)::int FROM active_contacts WHERE status='open' AND mode='bot') AS bot,
          (SELECT count(*)::int FROM active_contacts WHERE status='open' AND mode='human') AS human,
          (SELECT count(*)::int FROM appointments a WHERE a.status='confirmed'
            AND a.sync_state='pending' AND a.created_at>=${start}
            AND a.created_at<${end}) AS pending_sync`, params),
      db.query<{ date: string; count: number }>(`
        WITH dates AS (SELECT generate_series($1::date, $2::date - 1,
          interval '1 day')::date AS date), counts AS (
          SELECT (m.created_at AT TIME ZONE 'America/Bogota')::date AS date,
            count(DISTINCT m.conversation_id)::int AS count
          FROM messages m WHERE m.direction='inbound' AND m.created_at>=${start}
            AND m.created_at<${end} GROUP BY 1)
        SELECT to_char(d.date,'YYYY-MM-DD') AS date, COALESCE(c.count,0)::int AS count
        FROM dates d LEFT JOIN counts c USING(date) ORDER BY d.date`, params),
      db.query<{ seconds: number | null }>(`
        WITH inbound AS (
          SELECT m.id,m.conversation_id,m.created_at,
            lead(m.created_at) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at,m.id)
              AS next_inbound
          FROM messages m WHERE m.direction='inbound' AND m.created_at>=${start}
            AND m.created_at<${end}+interval '24 hours')
        SELECT round(percentile_cont(0.5) WITHIN GROUP
          (ORDER BY EXTRACT(EPOCH FROM (reply.created_at-i.created_at)))::numeric)::int
          AS seconds
        FROM inbound i JOIN LATERAL (
          SELECT o.created_at FROM messages o
          WHERE o.conversation_id=i.conversation_id AND o.direction='outbound'
            AND o.kind='text' AND o.delivery_status IN ('sent','delivered','read')
            AND o.created_at>i.created_at
            AND (i.next_inbound IS NULL OR o.created_at<i.next_inbound)
            AND o.created_at<=i.created_at+interval '24 hours'
          ORDER BY o.created_at LIMIT 1
        ) reply ON true
        WHERE i.created_at>=${start} AND i.created_at<${end}`, params),
      db.query<{ id: string; full_name: string; service_name: string | null;
        kind: string; starts_at: Date }>(`
        SELECT a.id,c.full_name,
          COALESCE((SELECT string_agg(s.name, ', ' ORDER BY s.name)
            FROM v2_appointment_items i JOIN services s ON s.id=i.service_id
            WHERE i.appointment_id=a.id),s.name) AS service_name,
          a.kind,a.starts_at
        FROM appointments a JOIN contacts c ON c.id=a.contact_id
        LEFT JOIN services s ON s.id=a.service_id
        WHERE a.status='confirmed' AND a.starts_at>=now()
        ORDER BY a.starts_at,a.id LIMIT 20`),
      db.query<{ service_id: string; name: string; count: number }>(`
        SELECT e.service_id,s.name,count(*)::int AS count
        FROM v2_exam_consultations e JOIN services s ON s.id=e.service_id
        WHERE e.created_at>=${start} AND e.created_at<${end}
        GROUP BY e.service_id,s.name ORDER BY count DESC,s.name LIMIT 5`, params)
    ]);
    const metrics = summary.rows[0]!;
    return {
      period: { days, from, until: today, timeZone: 'America/Bogota' },
      metrics: {
        conversations: metrics.conversations,
        newPatients: metrics.new_patients,
        appointments: metrics.appointments,
        conversionPercent: metrics.conversations
          ? Math.round(1000 * metrics.converted_patients / metrics.conversations) / 10 : null,
        activeBot: metrics.bot,
        activeHuman: metrics.human,
        medianResponseSeconds: response.rows[0]?.seconds ?? null,
        pendingSync: metrics.pending_sync
      },
      daily: daily.rows,
      upcoming: upcoming.rows.map(row => ({ ...row, starts_at: row.starts_at.toISOString() })),
      topExams: exams.rows.map(row => ({ serviceId: row.service_id, name: row.name,
        count: row.count }))
    };
  });
};
