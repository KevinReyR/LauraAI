import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireStaff, requireWorkflow, text } from '../security.js';

export const APPOINTMENT_REMINDER_TEXT =
  'Buen día. Te recordamos que tienes una cita con SAINSA IPS el {{1}} a las {{2}}, en modalidad {{3}}. Si necesitas reprogramarla o cancelarla, responde a este mensaje.';

export const v2ReminderRoutes:FastifyPluginAsync=async app=>{
  app.get('/v2/reminders/policy',async request=>{
    await requireStaff(request,['administracion','recepcion']);
    return {items:(await db.query('SELECT * FROM v2_reminder_policy ORDER BY key')).rows};
  });
  app.put('/v2/reminders/policy/:key',async request=>{
    const actor=await requireStaff(request,['administracion']);
    const key=(request.params as {key:string}).key;
    if(!['advance','near','preparation'].includes(key)) throw new ApiError(400,'Tipo inválido');
    const body=request.body as {enabled?:unknown;hoursBefore?:unknown;approvedText?:unknown};
    if(typeof body?.enabled!=='boolean'||!Number.isInteger(body.hoursBefore)||
      Number(body.hoursBefore)<1||Number(body.hoursBefore)>168)
      throw new ApiError(400,'Política inválida');
    const content=text(body.approvedText,500);
    if(body.enabled && (key==='preparation' || content!==APPOINTMENT_REMINDER_TEXT))
      throw new ApiError(400,'La política requiere la plantilla de cita aprobada; preparación está desactivada');
    await db.query(`UPDATE v2_reminder_policy SET enabled=$2,hours_before=$3,
      approved_text=$4,updated_at=now() WHERE key=$1`,[key,body.enabled,body.hoursBefore,content]);
    await db.query(`INSERT INTO audit_log(actor_id,action,entity_type,detail)
      VALUES($1,'v2.reminder.policy.update','reminder_policy',$2)`,[actor.id,JSON.stringify({key})]);
    return {ok:true};
  });
  app.post('/integration/v2/reminders/enqueue',async request=>{
    requireWorkflow(request);
    if(process.env.SAINSA_V2_REMINDERS_ENABLED!=='true'||
      !process.env.SAINSA_APPOINTMENT_REMINDER_TEMPLATE) return {enabled:false,queued:0};
    const result=await db.query(`INSERT INTO integration_outbox
      (kind,dedupe_key,payload,consumer_version,priority)
      SELECT 'whatsapp.appointment.reminder',
        'v2-reminder:'||p.key||':'||a.id::text||':'||a.starts_at::text,
        jsonb_build_object('appointmentId',a.id,'startsAt',a.starts_at::text,'policyKey',p.key,
          'to',COALESCE(c.phone_e164,c.whatsapp_user_id),'text',p.approved_text,
          'date',to_char(a.starts_at AT TIME ZONE 'America/Bogota','DD/MM/YYYY'),
          'time',to_char(a.starts_at AT TIME ZONE 'America/Bogota','HH12:MI AM'),
          'modality',CASE WHEN a.kind='domicilio' THEN 'domicilio' ELSE 'sede' END),2,70
      FROM appointments a JOIN contacts c ON c.id=a.contact_id
      CROSS JOIN v2_reminder_policy p
      WHERE p.key IN ('advance','near') AND p.enabled=true
        AND p.approved_text=$1 AND a.status='confirmed' AND a.sync_state='synced'
        AND c.consent_verified_at IS NOT NULL AND c.consent_form_date IS NOT NULL
        AND COALESCE(c.phone_e164,c.whatsapp_user_id) IS NOT NULL
        AND a.starts_at >= now()+make_interval(hours=>p.hours_before)
        AND a.starts_at < now()+make_interval(hours=>p.hours_before,mins=>15)
        AND EXISTS (SELECT 1 FROM integration_outbox o WHERE o.consumer_version=2
          AND o.status='done' AND o.kind='calendar.upsert'
          AND o.payload->>'appointmentId'=a.id::text)
      ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,[APPOINTMENT_REMINDER_TEXT]);
    return {enabled:true,queued:result.rowCount??0};
  });
};
