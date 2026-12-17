import {resolveZone} from './maps.js';
import type { FastifyPluginAsync } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { db, audit } from '../db.js';
import { ApiError, requireStaff, text, uuid } from '../security.js';

export type Rule = {
  id: string; kind: 'sede'|'domicilio'; service_id: string|null; location_id: string|null;
  weekday: number; start_time: string; end_time: string; slot_minutes: number; capacity: number;
};
type Booking = {
  contactId: string; serviceId?: string|null; ruleId: string; startsAt: string;
  address?: string|null; notes?: string|null; durationMinutes?: number;
};
export type AvailabilityQuery = {kind?:string;date?:string;locationId?:string;serviceId?:string;
  durationMinutes?:number};

export async function findAvailability(query: AvailabilityQuery) {
  const parsedDate = new Date(`${query.date}T12:00:00Z`);
  if (!['sede','domicilio'].includes(query.kind || '') || !/^\d{4}-\d{2}-\d{2}$/.test(query.date || '') ||
      Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0,10)!==query.date) {
    throw new ApiError(400, 'Tipo y fecha válidos requeridos');
  }
  const duration=Number(query.durationMinutes??0);
  if(!Number.isInteger(duration)||duration<0||duration>480)
    throw new ApiError(400,'Duración inválida');
  const rows = await db.query(
    `SELECT r.id AS rule_id,r.kind,r.location_id,r.service_id,r.slot_minutes,r.capacity,slots.starts_at,
     ((SELECT count(*)::int FROM appointments a WHERE a.rule_id=r.id
       AND a.starts_at<slots.starts_at+make_interval(mins=>GREATEST($5,r.slot_minutes))
       AND a.ends_at>slots.starts_at
       AND a.status='confirmed' AND a.v2_home_visit_id IS NULL)
      +(SELECT count(*)::int FROM v2_home_visits h WHERE h.rule_id=r.id
       AND h.starts_at<slots.starts_at+make_interval(mins=>GREATEST($5,r.slot_minutes))
       AND h.ends_at>slots.starts_at AND h.status='confirmed')) AS used
     FROM availability_rules r
     CROSS JOIN LATERAL generate_series(
       ($2::date+r.start_time) AT TIME ZONE 'America/Bogota',
       (($2::date+r.end_time) AT TIME ZONE 'America/Bogota')-make_interval(mins=>r.slot_minutes),
       make_interval(mins=>r.slot_minutes)
     ) AS slots(starts_at)
     WHERE r.active=true AND r.kind=$1 AND r.weekday=EXTRACT(DOW FROM $2::date)
       AND ($3::uuid IS NULL OR r.location_id=$3)
       AND (r.service_id IS NULL OR r.service_id=$4::uuid)
       AND slots.starts_at+make_interval(mins=>GREATEST($5,r.slot_minutes))
         <=(($2::date+r.end_time) AT TIME ZONE 'America/Bogota')
       AND slots.starts_at>now() ORDER BY slots.starts_at LIMIT 200`,
    [query.kind, query.date, query.locationId ? uuid(query.locationId) : null,
     query.serviceId ? uuid(query.serviceId) : null,duration]
  );
  return { items: rows.rows.filter(row => Number(row.used) < Number(row.capacity)) };
}

function localParts(date: Date): { weekday: number; minutes: number; isoDate: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const value = (type: string) => parts.find(p => p.type === type)?.value || '';
  const day = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(value('weekday'));
  return {
    weekday: day,
    minutes: Number(value('hour')) * 60 + Number(value('minute')),
    isoDate: `${value('year')}-${value('month')}-${value('day')}`
  };
}

function timeMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

export function validateSlot(rule: Rule, startsAt: string, durationMinutes=rule.slot_minutes): Date {
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime()) || !/([zZ]|[+-]\d{2}:\d{2})$/.test(startsAt)) {
    throw new ApiError(400, 'El horario debe incluir zona horaria');
  }
  if (date.getTime() < Date.now() + 5 * 60_000) throw new ApiError(409, 'El horario ya pasó');
  const local = localParts(date);
  const start = timeMinutes(rule.start_time);
  const end = timeMinutes(rule.end_time);
  if (local.weekday !== rule.weekday || local.minutes < start ||
      !Number.isInteger(durationMinutes)||durationMinutes<rule.slot_minutes||durationMinutes>480||
      local.minutes + durationMinutes > end ||
      (local.minutes - start) % rule.slot_minutes !== 0 ||
      date.getUTCSeconds() !== 0 || date.getUTCMilliseconds() !== 0) {
    throw new ApiError(400, 'Horario fuera de los cupos configurados');
  }
  return date;
}

async function queueCalendar(client: PoolClient, appointmentId: string, operation: 'upsert'|'delete', consumerVersion = 1): Promise<void> {
  const calendarEventId = `sainsa${appointmentId.replaceAll('-', '')}`;
  await client.query(
    "INSERT INTO integration_outbox (kind,dedupe_key,payload,consumer_version) VALUES ($1,$2,$3,$4)",
    [`calendar.${operation}`, `calendar:${appointmentId}:${randomUUID()}`,
     JSON.stringify({ appointmentId, calendarEventId }),consumerVersion]
  );
}

export async function bookAppointment(input: Booking, actorId: string|null, transactionClient?: PoolClient, consumerVersion = 1): Promise<{id:string; startsAt:string}> {
  const contactId = uuid(input.contactId);
  const ruleId = uuid(input.ruleId);
  const serviceId = input.serviceId ? uuid(input.serviceId) : null;
  const client = transactionClient || await db.connect();
  const ownsTransaction = !transactionClient;
  try {
    if (ownsTransaction) await client.query('BEGIN');
    const found = await client.query<Rule>(
      'SELECT * FROM availability_rules WHERE id=$1 AND active=true FOR UPDATE', [ruleId]
    );
    const rule = found.rows[0];
    if (!rule) throw new ApiError(404, 'Cupo no encontrado');
    const duration=Math.max(input.durationMinutes??rule.slot_minutes,rule.slot_minutes);
    const start = validateSlot(rule, input.startsAt,duration);
    if (rule.service_id && rule.service_id !== serviceId) throw new ApiError(409, 'El cupo corresponde a otro servicio');
    if (rule.kind === 'domicilio' && !input.address?.trim()) throw new ApiError(400, 'Se requiere dirección de domicilio');
    const contact = await client.query('SELECT id FROM contacts WHERE id=$1', [contactId]);
    if (!contact.rowCount) throw new ApiError(404, 'Contacto no encontrado');
    if (serviceId) {
      const service = await client.query('SELECT duration_minutes FROM services WHERE id=$1 AND active=true', [serviceId]);
      if (!service.rowCount) throw new ApiError(404, 'Servicio no encontrado');
      if (Number(service.rows[0].duration_minutes) > duration) {
        throw new ApiError(409, 'El servicio requiere un cupo más largo');
      }
    }
    const occupied = await client.query<{count:string}>(
      `SELECT ((SELECT count(*) FROM appointments WHERE rule_id=$1 AND starts_at<$3 AND ends_at>$2
        AND status='confirmed' AND v2_home_visit_id IS NULL)
        +(SELECT count(*) FROM v2_home_visits WHERE rule_id=$1 AND starts_at<$3
        AND ends_at>$2 AND status='confirmed'))::text AS count`,
      [ruleId, start,new Date(start.getTime()+duration*60_000)]
    );
    if (Number(occupied.rows[0]!.count) >= rule.capacity) throw new ApiError(409, 'El cupo ya está lleno');
    const end = new Date(start.getTime() + duration * 60_000);
    const inserted = await client.query<{id:string}>(
      `INSERT INTO appointments (contact_id,service_id,kind,location_id,rule_id,starts_at,ends_at,address,notes,consumer_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [contactId, serviceId, rule.kind, rule.location_id, ruleId, start, end,
       rule.kind === 'domicilio' ? input.address?.trim() : null, input.notes?.trim() || null,
       consumerVersion]
    );
    const id = inserted.rows[0]!.id;
    if(rule.kind==='domicilio'&&actorId){
      const hit=await resolveZone(input.address!,client);
      if(hit)await client.query('UPDATE appointments SET v2_coverage_zone_id=$2,travel_cents=$3 WHERE id=$1',[id,hit.zoneId,hit.rate.price*100]);
    }
    await queueCalendar(client, id, 'upsert', consumerVersion);
    if (ownsTransaction) {
      await client.query('COMMIT');
      await audit(actorId, 'appointment.create', 'appointment', id, { kind: rule.kind });
    }
    return { id, startsAt: start.toISOString() };
  } catch (error) {
    if (ownsTransaction) await client.query('ROLLBACK');
    throw error;
  } finally { if (ownsTransaction) client.release(); }
}

export async function cancelAppointment(id: string, actorId: string|null): Promise<void> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const original=await client.query<{consumer_version:number}>(`SELECT consumer_version
      FROM appointments WHERE id=$1 AND status='confirmed' AND v2_home_visit_id IS NULL
      FOR UPDATE`,[uuid(id)]);
    if(!original.rowCount) throw new ApiError(404,'Cita individual activa no encontrada');
    const changed = await client.query(
      "UPDATE appointments SET status='cancelled',sync_state='pending',updated_at=now() WHERE id=$1 AND status='confirmed' AND v2_home_visit_id IS NULL RETURNING id",
      [uuid(id)]
    );
    if (!changed.rowCount) throw new ApiError(404, 'Cita activa no encontrada');
    await queueCalendar(client, id, 'delete',original.rows[0]!.consumer_version);
    await client.query('COMMIT');
    await audit(actorId, 'appointment.cancel', 'appointment', id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function rescheduleAppointment(id: string, ruleId: string, startsAt: string, actorId: string|null, transactionClient?: PoolClient, consumerVersion = 1): Promise<void> {
  id = uuid(id); ruleId = uuid(ruleId);
  const client = transactionClient || await db.connect();
  const ownsTransaction = !transactionClient;
  try {
    if (ownsTransaction) await client.query('BEGIN');
    const original = await client.query<{kind:string;service_id:string|null;address:string|null;
      consumer_version:number;duration_minutes:number}>(
      `SELECT kind,service_id,address,consumer_version,
        EXTRACT(EPOCH FROM (ends_at-starts_at))/60 AS duration_minutes
       FROM appointments WHERE id=$1 AND status='confirmed'
       AND v2_home_visit_id IS NULL FOR UPDATE`, [id]
    );
    if (!original.rowCount) throw new ApiError(404, 'Cita activa no encontrada');
    const found = await client.query<Rule>('SELECT * FROM availability_rules WHERE id=$1 AND active=true FOR UPDATE', [ruleId]);
    const rule = found.rows[0];
    if (!rule || rule.kind !== original.rows[0]!.kind) throw new ApiError(409, 'Agenda incompatible');
    if (rule.service_id && rule.service_id !== original.rows[0]!.service_id) throw new ApiError(409, 'Servicio incompatible');
    const duration=Number(original.rows[0]!.duration_minutes);
    const start = validateSlot(rule, startsAt,duration);
    const occupied = await client.query<{count:string}>(
      `SELECT ((SELECT count(*) FROM appointments WHERE rule_id=$1 AND starts_at<$4 AND ends_at>$2
        AND status='confirmed' AND v2_home_visit_id IS NULL AND id<>$3)
        +(SELECT count(*) FROM v2_home_visits WHERE rule_id=$1 AND starts_at<$4
        AND ends_at>$2 AND status='confirmed'))::text AS count`,
      [ruleId, start, id,new Date(start.getTime()+duration*60_000)]
    );
    if (Number(occupied.rows[0]!.count) >= rule.capacity) throw new ApiError(409, 'El cupo ya está lleno');
    const end = new Date(start.getTime() + duration * 60_000);
    await client.query(
      `UPDATE appointments SET rule_id=$2,location_id=$3,starts_at=$4,ends_at=$5,
       sync_state='pending',consumer_version=$6,updated_at=now() WHERE id=$1`,
      [id, ruleId, rule.location_id, start, end,
        consumerVersion===2?2:original.rows[0]!.consumer_version]
    );
    await queueCalendar(client, id, 'upsert',
      consumerVersion===2?2:original.rows[0]!.consumer_version);
    if (ownsTransaction) {
      await client.query('COMMIT');
      await audit(actorId, 'appointment.reschedule', 'appointment', id);
    }
  } catch (error) {
    if (ownsTransaction) await client.query('ROLLBACK');
    throw error;
  } finally { if (ownsTransaction) client.release(); }
}

export const appointmentRoutes: FastifyPluginAsync = async (app) => {
  app.get('/availability-rules', async (request) => {
    await requireStaff(request, ['administracion','recepcion']);
    const rows = await db.query('SELECT * FROM availability_rules ORDER BY kind,weekday,start_time');
    return { items: rows.rows };
  });

  app.post('/availability-rules', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const body = request.body as Record<string,unknown>;
    const kind = text(body.kind, 20);
    if (!['sede','domicilio'].includes(kind)) throw new ApiError(400, 'Tipo de agenda inválido');
    const weekday = Number(body.weekday);
    const slot = Number(body.slotMinutes);
    const capacity = Number(body.capacity);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
        !Number.isInteger(slot) || slot < 10 || slot > 240 ||
        !Number.isInteger(capacity) || capacity < 1 || capacity > 100) throw new ApiError(400, 'Regla de cupos inválida');
    const startTime = text(body.startTime, 5);
    const endTime = text(body.endTime, 5);
    if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) || startTime >= endTime) {
      throw new ApiError(400, 'Horario inválido');
    }
    const locationId = body.locationId ? uuid(body.locationId) : null;
    if (kind === 'sede' && !locationId) throw new ApiError(400, 'Selecciona una sede');
    const serviceId = body.serviceId ? uuid(body.serviceId) : null;
    const result = await db.query<{id:string}>(
      `INSERT INTO availability_rules (kind,service_id,location_id,weekday,start_time,end_time,slot_minutes,capacity)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [kind, serviceId, locationId, weekday, startTime, endTime, slot, capacity]
    );
    await audit(actor.id, 'availability.create', 'availability_rule', result.rows[0]!.id);
    return reply.code(201).send({ id: result.rows[0]!.id });
  });

  app.get('/availability', async (request) => {
    await requireStaff(request, ['administracion','recepcion']);
    return findAvailability(request.query as AvailabilityQuery);
  });

  app.get('/appointments', async (request) => {
    await requireStaff(request, ['administracion','recepcion','auxiliar']);
    const rows = await db.query(
      `SELECT a.*,c.full_name,c.phone_e164,
         COALESCE((SELECT string_agg(CASE WHEN si.active THEN si.name
           ELSE 'Servicio retirado' END, ', ' ORDER BY si.name)
           FROM v2_appointment_items i JOIN services si ON si.id=i.service_id
           WHERE i.appointment_id=a.id),
           CASE WHEN s.active=true THEN s.name WHEN s.id IS NOT NULL
             THEN 'Servicio retirado' ELSE NULL END) AS service_name,
         (SELECT array_agg(i.service_id::text ORDER BY si.name)
           FROM v2_appointment_items i JOIN services si ON si.id=i.service_id
           WHERE i.appointment_id=a.id) AS service_ids,
         l.name AS location_name
       FROM appointments a JOIN contacts c ON c.id=a.contact_id
       LEFT JOIN services s ON s.id=a.service_id LEFT JOIN locations l ON l.id=a.location_id
       WHERE a.starts_at>now()-interval '30 days' ORDER BY a.starts_at LIMIT 300`
    );
    return { items: rows.rows };
  });

  app.post('/appointments', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const body = request.body as Booking;
    const item = await bookAppointment(body, actor.id);
    return reply.code(201).send(item);
  });

  app.post('/appointments/:id/cancel', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    await cancelAppointment((request.params as {id:string}).id, actor.id);
    return { ok: true };
  });

  app.post('/appointments/:id/reschedule', async (request) => {
    const actor = await requireStaff(request, ['administracion','recepcion']);
    const body = request.body as {ruleId:string;startsAt:string};
    await rescheduleAppointment((request.params as {id:string}).id, body.ruleId, body.startsAt, actor.id);
    return { ok: true };
  });
};

