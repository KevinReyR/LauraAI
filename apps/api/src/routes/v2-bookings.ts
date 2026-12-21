import {requestConsent} from '../consent.js';
import {resolveZone} from './maps.js';
import type { FastifyPluginAsync } from 'fastify';
import { randomInt, randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { ApiError, whatsappRecipient, requireWorkflow, text, uuid } from '../security.js';
import { bookAppointment, findAvailability, rescheduleAppointment, validateSlot,
  type Rule } from './appointments.js';

export const v2BookingRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/appointments',async request=>{
    requireWorkflow(request);
    const mobile=whatsappRecipient((request.query as {phone?:unknown}).phone);
    const found=await db.query(`SELECT a.id,a.kind,a.service_id,a.location_id,a.starts_at,
      a.updated_at::text AS appointment_version,
      a.address,s.name AS service_name FROM appointments a JOIN contacts c ON c.id=a.contact_id
      LEFT JOIN services s ON s.id=a.service_id WHERE (c.phone_e164=$1 OR c.whatsapp_user_id=$1) AND a.status='confirmed'
      AND a.starts_at>now() ORDER BY a.starts_at LIMIT 20`,[mobile]);
    return {items:found.rows};
  });

  app.post('/integration/v2/offers',async request=>{
    requireWorkflow(request);
    const body=request.body as {phone?:unknown;conversationId?:unknown;serviceId?:unknown;
      appointmentId?:unknown;kind?:unknown;date?:unknown;locationId?:unknown;
      address?:unknown;coverageZoneId?:unknown};
    const mobile=whatsappRecipient(body?.phone),conversationId=uuid(body?.conversationId);
    const kind=text(body?.kind,12);
    if (!['sede','domicilio'].includes(kind)) throw new ApiError(400,'Modalidad inválida');
    const date=text(body?.date,10);
    const appointmentId=body.appointmentId?uuid(body.appointmentId):null;
    const serviceId=body.serviceId?uuid(body.serviceId):null;
    const locationId=body.locationId?uuid(body.locationId):null;
    const address=body.address?text(body.address,300):null;
    const coverageZoneId=(address?(await resolveZone(address))?.zoneId:null)??(body.coverageZoneId?uuid(body.coverageZoneId):null);
    const person=await db.query<{id:string;mode:string}>(`SELECT c.id,v.mode FROM contacts c
      JOIN conversations v ON v.contact_id=c.id WHERE (c.phone_e164=$1 OR c.whatsapp_user_id=$1) AND v.id=$2`,[mobile,conversationId]);
    if (!person.rowCount||person.rows[0]!.mode!=='bot') throw new ApiError(409,'Conversación no disponible');
    let requestedService=serviceId;
    let requestedLocation=locationId;
    if (appointmentId) {
      const existing=await db.query<{service_id:string|null;kind:string;location_id:string|null;updated_at:Date}>(
        `SELECT service_id,kind,location_id,updated_at FROM appointments WHERE id=$1 AND contact_id=$2
         AND status='confirmed' AND starts_at>now() AND v2_home_visit_id IS NULL`,
        [appointmentId,person.rows[0]!.id]);
      if (!existing.rowCount) throw new ApiError(404,'Cita activa no encontrada');
      if (existing.rows[0]!.kind!==kind) throw new ApiError(409,'El cambio de modalidad requiere una nueva cotización');
      requestedService=existing.rows[0]!.service_id;
      requestedLocation||=existing.rows[0]!.location_id;
    }
    if (!requestedService) throw new ApiError(400,'Selecciona un servicio');
    if (kind==='domicilio') {
      if (!address||!coverageZoneId) throw new ApiError(400,'Valida cobertura y dirección antes de ofrecer domicilio');
      const zone=await db.query(`SELECT 1 FROM v2_coverage_zones z JOIN v2_exams e ON e.service_id=$2
        WHERE z.id=$1 AND z.active=true AND e.home_eligible=true`,[coverageZoneId,requestedService]);
      if (!zone.rowCount) throw new ApiError(409,'Domicilio no habilitado para esta zona o examen');
    }
    if (kind==='sede'&&!requestedLocation) throw new ApiError(400,'Selecciona una sede');
    const slots=await findAvailability({kind,date,locationId:requestedLocation??undefined,
      serviceId:requestedService});
    const selected=(slots.items as Array<{rule_id:string;starts_at:Date;slot_minutes:number}>).slice(0,5);
    const offered:Array<{code:string;startsAt:string;ruleId:string}>=[];
    for (const slot of selected) {
      for (let attempt=0;attempt<6;attempt++) {
        const code=String(randomInt(100000,1000000));
        try {
          await db.query(`INSERT INTO appointment_offers(code,contact_id,conversation_id,appointment_id,
            appointment_version,service_id,rule_id,starts_at,address,coverage_zone_id,consumer_version)
            VALUES($1,$2,$3,$4,(SELECT updated_at FROM appointments WHERE id=$4),
              $5,$6,$7,$8,$9,2)`,[code,person.rows[0]!.id,
            conversationId,appointmentId,requestedService,slot.rule_id,
            slot.starts_at,address,coverageZoneId]);
          offered.push({code,startsAt:new Date(slot.starts_at).toISOString(),ruleId:slot.rule_id});
          break;
        } catch(error) {
          if ((error as {code?:string}).code!=='23505'||attempt===5) throw error;
        }
      }
    }
    return {items:offered,expiresInMinutes:30,kind,
      message:offered.length?'Responde con el código del horario que prefieres para confirmar la cita.':
        'No hay cupos disponibles para esa fecha.'};
  });

  app.post('/integration/v2/offers/redeem',async request=>{
    requireWorkflow(request);
    const body=request.body as {phone?:unknown;code?:unknown;conversationId?:unknown};
    const mobile=whatsappRecipient(body?.phone),conversationId=uuid(body?.conversationId);
    const code=text(body?.code,6);
    if (!/^\d{6}$/.test(code)) throw new ApiError(400,'Código inválido');
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const found=await client.query<{id:string;contact_id:string;appointment_id:string|null;
        appointment_version_text:string|null;service_id:string|null;rule_id:string;starts_at:Date;
        address:string|null;fulfilled_appointment_id:string|null;kind:string;mode:string}>(
        `SELECT o.*,o.appointment_version::text AS appointment_version_text,r.kind,v.mode
         FROM appointment_offers o JOIN contacts c ON c.id=o.contact_id
         JOIN availability_rules r ON r.id=o.rule_id JOIN conversations v ON v.id=o.conversation_id
         WHERE o.code=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2) AND o.conversation_id=$3 AND o.consumer_version=2
           AND o.expires_at>now() FOR UPDATE OF o`,[code,mobile,conversationId]);
      const offer=found.rows[0];
      if (!offer) throw new ApiError(404,'Oferta vencida o no encontrada');
      if (offer.fulfilled_appointment_id) {
        await client.query('COMMIT');
        return {id:offer.fulfilled_appointment_id,duplicate:true,rescheduled:Boolean(offer.appointment_id)};
      }
      if (offer.mode!=='bot') throw new ApiError(409,'Conversación en atención humana');
      if(offer.kind==='domicilio'&&(await client.query('SELECT 1 FROM coverage_maps WHERE published LIMIT 1')).rowCount){
        const ok=await client.query('SELECT 1 FROM appointment_offers o JOIN v2_coverage_zones z ON z.id=o.coverage_zone_id WHERE o.id=$1 AND z.active AND z.map_revision IS NOT NULL',[offer.id]);
        if(!ok.rowCount)throw new ApiError(409,'La cobertura cambió. Solicita nuevos horarios');
      }
      let appointmentId:string;
      if (offer.appointment_id) {
        const existing=await client.query(`SELECT id FROM appointments WHERE id=$1 AND contact_id=$2
          AND status='confirmed' AND v2_home_visit_id IS NULL AND updated_at=$3 FOR UPDATE`,
          [offer.appointment_id,
          offer.contact_id,offer.appointment_version_text]);
        if (!existing.rowCount) throw new ApiError(409,'La cita cambió; solicita nuevos cupos');
        await rescheduleAppointment(offer.appointment_id,offer.rule_id,
          offer.starts_at.toISOString(),null,client,2);
        appointmentId=offer.appointment_id;
      } else {
        const booked=await bookAppointment({contactId:offer.contact_id,serviceId:offer.service_id,
          ruleId:offer.rule_id,startsAt:offer.starts_at.toISOString(),address:offer.address},null,client,2);
        appointmentId=booked.id;
      }
      await client.query(`UPDATE appointment_offers SET redeemed_at=now(),fulfilled_appointment_id=$2
        WHERE id=$1`,[offer.id,appointmentId]);
      await client.query(`UPDATE appointment_offers SET expires_at=now()
        WHERE conversation_id=$1 AND consumer_version=2 AND id<>$2 AND redeemed_at IS NULL`,
        [conversationId,offer.id]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
        VALUES($1,$2,$3,2,20) ON CONFLICT(dedupe_key) DO NOTHING`,[
        offer.appointment_id?'whatsapp.appointment.rescheduled':'whatsapp.appointment.confirmation',
        `v2-booking-confirm:${offer.id}`,JSON.stringify({appointmentId,to:mobile,
          startsAt:offer.starts_at.toISOString(),text:`Tu cita quedó ${offer.appointment_id?'reprogramada':'confirmada'} para ${offer.starts_at.toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'})}.`})]);
      if(!offer.appointment_id)await requestConsent(client,offer.contact_id,mobile,appointmentId,false,
        'v2-booking-confirm:'+offer.id);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES(NULL,$1,'appointment',$2,$3)`,[offer.appointment_id?'appointment.reschedule.v2':
        'appointment.create.v2',appointmentId,JSON.stringify({offerId:offer.id})]);
      await client.query('COMMIT');
      return {id:appointmentId,duplicate:false,rescheduled:Boolean(offer.appointment_id),
        startsAt:offer.starts_at.toISOString(),kind:offer.kind};
    } catch(error) {await client.query('ROLLBACK');throw error;}
    finally {client.release();}
  });

  app.post('/integration/v2/appointments/:id/change',async request=>{
    requireWorkflow(request);
    const appointmentId=uuid((request.params as {id:string}).id);
    const body=request.body as {phone?:unknown;expectedVersion?:unknown;ruleId?:unknown;
      startsAt?:unknown;address?:unknown;coverageZoneId?:unknown;quoteId?:unknown;
      confirmedTotalCents?:unknown;confirmed?:unknown};
    const mobile=whatsappRecipient(body?.phone),ruleId=uuid(body?.ruleId);
    const startsAt=text(body?.startsAt,40),version=text(body?.expectedVersion,60);
    const address=body.address?text(body.address,300):null;
    const zoneId=(address?(await resolveZone(address))?.zoneId:null)??(body.coverageZoneId?uuid(body.coverageZoneId):null);
    const quoteId=uuid(body.quoteId);
    if(body.confirmed!==true||!Number.isSafeInteger(body.confirmedTotalCents)||
      Number(body.confirmedTotalCents)<0) throw new ApiError(400,'Confirma el cambio y el total');
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const current=await client.query<{id:string;service_id:string|null;kind:string}>(
        `SELECT a.id,a.service_id,a.kind FROM appointments a
         JOIN contacts c ON c.id=a.contact_id WHERE a.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2)
           AND a.status='confirmed' AND a.starts_at>now() AND a.updated_at=$3
           AND a.v2_home_visit_id IS NULL
         FOR UPDATE OF a`,[appointmentId,mobile,version]);
      if(!current.rowCount) throw new ApiError(409,'La cita cambió o no está disponible');
      const appointment=current.rows[0]!;
      const found=await client.query<Rule>(`SELECT * FROM availability_rules WHERE id=$1
        AND active=true FOR UPDATE`,[ruleId]);
      const rule=found.rows[0];
      if(!rule) throw new ApiError(404,'Cupo no encontrado');
      if(rule.service_id&&rule.service_id!==appointment.service_id)
        throw new ApiError(409,'Servicio incompatible');
      const start=validateSlot(rule,startsAt);
      if(rule.kind==='domicilio'){
        if(!address||!zoneId) throw new ApiError(400,'Falta dirección o zona de cobertura');
        const eligible=await client.query(`SELECT 1 FROM v2_coverage_zones z
          JOIN v2_exams e ON e.service_id=$2 AND e.home_eligible=true
          WHERE z.id=$1 AND z.active=true`,[zoneId,appointment.service_id]);
        if(!eligible.rowCount) throw new ApiError(409,'Domicilio no habilitado');
      }
      const lockedQuote=await client.query(`SELECT q.id FROM v2_quotes q
        JOIN contacts c ON c.id=q.contact_id WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2)
          AND q.status='draft' AND q.expires_at>now()
          AND NOT EXISTS(SELECT 1 FROM v2_quote_items other
            WHERE other.quote_id=q.id AND other.service_id<>$3)
        FOR UPDATE OF q`,[quoteId,mobile,appointment.service_id]);
      if(!lockedQuote.rowCount) throw new ApiError(409,'Cotización no disponible para esta cita');
      const quote=await client.query<{id:string;total_cents:string}>(
        `SELECT q.id,(sum(i.unit_price_cents*i.quantity)+
          CASE WHEN $4='domicilio' THEN COALESCE(z.fee_cents,0) ELSE 0 END)::bigint::text
          AS total_cents
         FROM v2_quotes q JOIN contacts c ON c.id=q.contact_id
         JOIN v2_quote_items i ON i.quote_id=q.id
         LEFT JOIN v2_coverage_zones z ON z.id=$5 AND z.active=true
         WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2) AND q.status='draft'
           AND q.expires_at>now() AND i.service_id=$3
           AND ($4='sede' OR z.id IS NOT NULL)
         GROUP BY q.id,z.fee_cents`,[quoteId,mobile,appointment.service_id,rule.kind,zoneId]);
      if(!quote.rowCount||Number(quote.rows[0]!.total_cents)!==body.confirmedTotalCents)
        throw new ApiError(409,'Cotización o total vigente no coincide');
      const occupied=await client.query<{count:string}>(`SELECT ((SELECT count(*) FROM appointments
        WHERE rule_id=ANY(schedule_rules($1)) AND starts_at<$4 AND ends_at>$2 AND status='confirmed'
          AND v2_home_visit_id IS NULL AND id<>$3)
        +(SELECT count(*) FROM v2_home_visits WHERE rule_id=ANY(schedule_rules($1)) AND starts_at<$4 AND ends_at>$2
          AND status='confirmed'))::text AS count`,
        [ruleId,start,appointmentId,new Date(start.getTime()+rule.slot_minutes*60000)]);
      if(Number(occupied.rows[0]!.count)>=rule.capacity) throw new ApiError(409,'Cupo lleno');
      const end=new Date(start.getTime()+rule.slot_minutes*60000);
      await client.query(`UPDATE appointments SET kind=$2,location_id=$3,rule_id=$4,
        starts_at=$5,ends_at=$6,address=$7,v2_coverage_zone_id=$8,
        sync_state='pending',consumer_version=2,updated_at=now()
        WHERE id=$1`,[appointmentId,rule.kind,rule.location_id,ruleId,start,end,
        rule.kind==='domicilio'?address:null,rule.kind==='domicilio'?zoneId:null]);
      await client.query(`UPDATE v2_quotes SET modality=$2,coverage_zone_id=$3,
        home_address=$4,version=version+1,updated_at=now() WHERE id=$1`,
        [quoteId,rule.kind,rule.kind==='domicilio'?zoneId:null,
          rule.kind==='domicilio'?address:null]);
      await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE appointment_id=$1
        AND consumer_version=2 AND redeemed_at IS NULL`,[appointmentId]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
        consumer_version,priority) VALUES('calendar.upsert',$1,$2,2,30)`,
        [`v2-change-calendar:${appointmentId}:${randomUUID()}`,
          JSON.stringify({appointmentId})]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
        consumer_version,priority) VALUES('whatsapp.appointment.rescheduled',$1,$2,2,20)`,
        [`v2-change-notice:${appointmentId}:${randomUUID()}`,
          JSON.stringify({appointmentId,to:mobile,startsAt:start.toISOString(),
            text:`Tu cita quedó reprogramada para ${start.toLocaleString('es-CO',
              {timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'})}.`})]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES(NULL,'appointment.change.v2','appointment',$1,$2)`,
        [appointmentId,JSON.stringify({from:appointment.kind,to:rule.kind,quoteId})]);
      await client.query('COMMIT');
      return {success:true,appointmentId,kind:rule.kind,startsAt:start.toISOString()};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.post('/integration/v2/appointments/:id/exams',async request=>{
    requireWorkflow(request);
    const appointmentId=uuid((request.params as {id:string}).id);
    const body=request.body as {phone?:unknown;expectedVersion?:unknown;quoteId?:unknown;
      confirmedTotalCents?:unknown;confirmed?:unknown};
    const mobile=whatsappRecipient(body?.phone),version=text(body?.expectedVersion,60);
    const quoteId=uuid(body?.quoteId);
    if(body.confirmed!==true||!Number.isSafeInteger(body.confirmedTotalCents)||
      Number(body.confirmedTotalCents)<0) throw new ApiError(400,'Confirma los exámenes y el total');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const found=await client.query<{id:string;kind:string;service_id:string|null;
        v2_coverage_zone_id:string|null}>(`SELECT a.id,a.kind,a.service_id,
          a.v2_coverage_zone_id FROM appointments a JOIN contacts c ON c.id=a.contact_id
          WHERE a.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2) AND a.status='confirmed'
            AND a.starts_at>now() AND a.updated_at=$3
            AND a.v2_home_visit_id IS NULL FOR UPDATE OF a`,
        [appointmentId,mobile,version]);
      const appointment=found.rows[0];
      if(!appointment) throw new ApiError(409,'La cita cambió o pertenece a una visita compartida');
      const quote=await client.query<{id:string;modality:string;coverage_zone_id:string|null}>(
        `SELECT q.id,q.modality,q.coverage_zone_id FROM v2_quotes q
         JOIN contacts c ON c.id=q.contact_id WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2)
           AND q.status='draft' AND q.expires_at>now() FOR UPDATE OF q`,[quoteId,mobile]);
      if(!quote.rowCount||quote.rows[0]!.modality!==appointment.kind)
        throw new ApiError(409,'Cotización no vigente para esta modalidad');
      const items=await client.query<{service_id:string;quantity:number;
        unit_price_cents:string;duration_minutes:number;home_eligible:boolean}>(
        `SELECT i.service_id,i.quantity,i.unit_price_cents::text,
          s.duration_minutes,e.home_eligible FROM v2_quote_items i
         JOIN services s ON s.id=i.service_id AND s.active=true
         JOIN v2_exams e ON e.service_id=s.id WHERE i.quote_id=$1
         ORDER BY i.service_id`,[quoteId]);
      if(!items.rowCount||!appointment.service_id||
        !items.rows.some(item=>item.service_id===appointment.service_id))
        throw new ApiError(409,'La cotización debe conservar el examen principal');
      if(appointment.kind==='domicilio'&&items.rows.some(item=>!item.home_eligible))
        throw new ApiError(409,'Examen no habilitado a domicilio');
      const slot=await client.query<{slot_minutes:number}>(
        'SELECT slot_minutes FROM availability_rules WHERE id=(SELECT rule_id FROM appointments WHERE id=$1)',
        [appointmentId]);
      if(items.rows.reduce((sum,item)=>sum+item.duration_minutes*item.quantity,0)>
        slot.rows[0]!.slot_minutes)
        throw new ApiError(409,'La duración de los exámenes supera la franja');
      const total=items.rows.reduce((sum,item)=>sum+
        Number(item.unit_price_cents)*item.quantity,0);
      const zoneId=appointment.v2_coverage_zone_id??quote.rows[0]!.coverage_zone_id;
      let fee=0;
      if(appointment.kind==='domicilio'){
        if(!zoneId) throw new ApiError(409,'Vuelve a validar cobertura');
        const zone=await client.query<{fee_cents:string}>(`SELECT fee_cents::text
          FROM v2_coverage_zones WHERE id=$1 AND active=true`,[zoneId]);
        if(!zone.rowCount) throw new ApiError(409,'Zona fuera de cobertura');
        fee=Number(zone.rows[0]!.fee_cents);
      }
      if(!Number.isSafeInteger(total+fee)||total+fee!==body.confirmedTotalCents)
        throw new ApiError(409,'El total confirmado cambió');
      await client.query('DELETE FROM v2_appointment_items WHERE appointment_id=$1',[appointmentId]);
      for(const item of items.rows) await client.query(`INSERT INTO v2_appointment_items
        (appointment_id,service_id,quantity,unit_price_cents) VALUES($1,$2,$3,$4)`,
        [appointmentId,item.service_id,item.quantity,item.unit_price_cents]);
      await client.query(`UPDATE appointments SET v2_quote_id=$2,
        v2_coverage_zone_id=$3,updated_at=now() WHERE id=$1`,
        [appointmentId,quoteId,zoneId]);
      await client.query(`UPDATE v2_quotes SET status='accepted',version=version+1,
        updated_at=now() WHERE id=$1`,[quoteId]);
      await client.query(`INSERT INTO integration_outbox
        (kind,dedupe_key,payload,consumer_version,priority)
        VALUES('whatsapp.text',$1,$2,2,20) ON CONFLICT(dedupe_key) DO NOTHING`,
        [`v2-exams-change:${quoteId}`,JSON.stringify({appointmentId,to:mobile,
          text:'Actualizamos los exámenes de tu cita. Si necesitas revisar el detalle, escríbenos por este chat.'})]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES(NULL,'appointment.exams.v2.change','appointment',$1,$2)`,
        [appointmentId,JSON.stringify({quoteId,totalCents:total+fee})]);
      await client.query('COMMIT');
      return {appointmentId,quoteId,totalCents:total+fee,items:items.rows.length};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });
};
