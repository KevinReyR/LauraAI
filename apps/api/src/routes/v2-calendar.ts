import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireWorkflow, uuid } from '../security.js';

export const v2CalendarRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/calendar/appointments/:id',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const found=await db.query<{id:string;kind:string;status:string;starts_at:Date;ends_at:Date;
      address:string|null;location_address:string|null;updated_at:Date;calendar_id:string|null;
      v2_home_visit_id:string|null;
      event_id:string|null}>(`SELECT a.id,a.kind,a.status,a.starts_at,a.ends_at,a.address,
      l.address AS location_address,a.updated_at,m.calendar_id,m.event_id,
      a.v2_home_visit_id
      FROM appointments a LEFT JOIN locations l ON l.id=a.location_id
      LEFT JOIN v2_calendar_mappings m ON m.appointment_id=a.id WHERE a.id=$1`,[id]);
    const row=found.rows[0];
    if (!row) throw new ApiError(404,'Cita no encontrada');
    const calendarId=row.kind==='domicilio'?process.env.SAINSA_CALENDAR_HOME_ID:
      process.env.SAINSA_CALENDAR_ONSITE_ID;
    if (!calendarId) throw new ApiError(503,'Calendario V2 no configurado');
    return {appointmentId:id,status:row.status,kind:row.kind,startsAt:row.starts_at,
      endsAt:row.ends_at,appointmentVersion:row.updated_at,calendarId,
      eventId:row.event_id??`sainsa${(row.v2_home_visit_id??id).replaceAll('-','')}`,
      previousCalendarId:row.calendar_id,
      summary:row.v2_home_visit_id?'Visita SAINSA IPS':'Cita SAINSA IPS',
      description:`Referencia ${row.v2_home_visit_id??id}. Gestionar cambios en el portal SAINSA.`,
      location:row.kind==='domicilio'?(row.address??'Domicilio'):(row.location_address??'Sede SAINSA')};
  });

  app.post('/integration/v2/calendar/reconcile',async request=>{
    requireWorkflow(request);
    const found=await db.query<{id:string;status:string}>(`SELECT a.id,a.status
      FROM appointments a LEFT JOIN v2_calendar_mappings m ON m.appointment_id=a.id
      WHERE EXISTS (SELECT 1 FROM integration_outbox o WHERE o.consumer_version=2
        AND o.kind IN ('calendar.upsert','calendar.delete')
        AND o.payload->>'appointmentId'=a.id::text)
        AND (a.sync_state IN ('pending','failed') OR
          (a.status='confirmed' AND m.appointment_version IS DISTINCT FROM a.updated_at))
      ORDER BY a.updated_at LIMIT 100`);
    let queued=0;
    for(const item of found.rows){
      const result=await db.query(`INSERT INTO integration_outbox
        (kind,dedupe_key,payload,consumer_version,priority)
        VALUES($1,$2,$3,2,40) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,[
        item.status==='cancelled'?'calendar.delete':'calendar.upsert',
        `v2-reconcile:${item.id}:${new Date().toISOString().slice(0,13)}`,
        JSON.stringify({appointmentId:item.id})]);
      queued+=result.rowCount??0;
    }
    return {scanned:found.rowCount,queued};
  });
};
