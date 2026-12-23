import {resolveZone} from './maps.js';
import type {FastifyPluginAsync} from 'fastify';
import {randomUUID} from 'node:crypto';
import {db} from '../db.js';
import {ApiError,requireStaff,text,uuid} from '../security.js';
import {config} from '../config.js';
import {validateSlot,type Rule} from './appointments.js';

type VisitPatient={contactId:unknown;quoteId:unknown;confirmedTotalCents:unknown};
type QuoteItem={service_id:string;quantity:number;unit_price_cents:string;home_eligible:boolean};
const validCents=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0;

export const v2OperationsRoutes:FastifyPluginAsync=async app=>{
  app.post('/v2/appointments/:id/exams/quote',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {serviceIds?:unknown};
    if(!Array.isArray(body?.serviceIds)||body.serviceIds.length<1||
      body.serviceIds.length>20) throw new ApiError(400,'Selecciona entre 1 y 20 exámenes');
    const serviceIds=(body.serviceIds as unknown[]).map(uuid);
    if(new Set(serviceIds).size!==serviceIds.length)
      throw new ApiError(400,'No repitas exámenes');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const found=await client.query<{contact_id:string;kind:string;service_id:string|null;
        appointment_version:string;zone_id:string|null;address:string|null;
        slot_minutes:number}>(`SELECT a.contact_id,a.kind,a.service_id,
        a.updated_at::text AS appointment_version,
        a.v2_coverage_zone_id AS zone_id,a.address,r.slot_minutes
        FROM appointments a JOIN availability_rules r ON r.id=a.rule_id
        WHERE a.id=$1 AND a.status='confirmed' AND a.starts_at>now()
          AND a.v2_home_visit_id IS NULL FOR UPDATE OF a`,[id]);
      const appointment=found.rows[0];
      if(!appointment) throw new ApiError(404,'Cita individual activa no encontrada');
      if(!appointment.service_id||!serviceIds.includes(appointment.service_id))
        throw new ApiError(409,'Conserva el examen principal de la cita');
      const items=await client.query<{id:string;name:string;price_cents:string;
        duration_minutes:number;home_eligible:boolean}>(`SELECT s.id,s.name,
        (s.price_cop*100)::bigint::text AS price_cents,s.duration_minutes,
        e.home_eligible FROM services s JOIN v2_exams e ON e.service_id=s.id
        WHERE s.id=ANY($1::uuid[]) AND s.active=true ORDER BY s.name`,[serviceIds]);
      if(items.rowCount!==serviceIds.length||
        (appointment.kind==='domicilio'&&items.rows.some(item=>!item.home_eligible)))
        throw new ApiError(409,'Examen no disponible para esta cita');
      if(items.rows.reduce((sum,item)=>sum+item.duration_minutes,0)>
        appointment.slot_minutes) throw new ApiError(409,'La franja no alcanza para los exámenes');
      let fee=0;
      if(appointment.kind==='domicilio'){
        if(!appointment.zone_id||!appointment.address)
          throw new ApiError(409,'Valida primero la cobertura del domicilio');
        const zone=await client.query<{fee_cents:string}>(`SELECT fee_cents::text
          FROM v2_coverage_zones WHERE id=$1 AND active=true`,[appointment.zone_id]);
        if(!zone.rowCount) throw new ApiError(409,'Zona fuera de cobertura');
        fee=Number(zone.rows[0]!.fee_cents);
      }
      const itemTotal=items.rows.reduce((sum,item)=>sum+Number(item.price_cents),0);
      if(!validCents(itemTotal+fee)) throw new ApiError(409,'Total no disponible');
      const quote=(await client.query<{id:string}>(`INSERT INTO v2_quotes
        (contact_id,modality,coverage_zone_id,home_address,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '30 minutes') RETURNING id`,
        [appointment.contact_id,appointment.kind,appointment.zone_id,
          appointment.address])).rows[0]!;
      for(const item of items.rows) await client.query(`INSERT INTO v2_quote_items
        (quote_id,service_id,unit_price_cents) VALUES($1,$2,$3)`,
        [quote.id,item.id,item.price_cents]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'appointment.exams.v2.quote','appointment',$2,$3)`,
        [actor.id,id,JSON.stringify({quoteId:quote.id})]);
      await client.query('COMMIT');
      return {quoteId:quote.id,appointmentVersion:appointment.appointment_version,
        items:items.rows.map(item=>({id:item.id,name:item.name,
          priceCents:Number(item.price_cents)})),serviceTotalCents:itemTotal,
        travelFeeCents:fee,totalCents:itemTotal+fee,expiresInMinutes:30};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.post('/v2/appointments/:id/exams/confirm',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {quoteId?:unknown;appointmentVersion?:unknown;
      confirmedTotalCents?:unknown;confirmed?:unknown};
    const quoteId=uuid(body?.quoteId),version=text(body?.appointmentVersion,60);
    if(body.confirmed!==true||!validCents(body.confirmedTotalCents))
      throw new ApiError(400,'Confirma el total de la cotización');
    const contact=await db.query<{phone_e164:string}>(`SELECT COALESCE(c.phone_e164,c.whatsapp_user_id) AS phone_e164
      FROM appointments a JOIN contacts c ON c.id=a.contact_id WHERE a.id=$1`,[id]);
    if(!contact.rowCount) throw new ApiError(404,'Cita no encontrada');
    const result=await app.inject({method:'POST',
      url:`/api/integration/v2/appointments/${id}/exams`,
      headers:{'x-workflow-secret':config.workflowSecret},payload:{
        phone:contact.rows[0]!.phone_e164,expectedVersion:version,quoteId,
        confirmedTotalCents:body.confirmedTotalCents,confirmed:true}});
    if(result.statusCode!==200){
      const error=(result.json() as {error?:string}).error;
      throw new ApiError(result.statusCode,error??'No se pudo confirmar el cambio');
    }
    await db.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
      VALUES($1,'appointment.exams.v2.staff_confirm','appointment',$2,$3)`,
      [actor.id,id,JSON.stringify({quoteId})]);
    return result.json();
  });

  app.post('/v2/home-visits/quotes',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const body=request.body as {coverageZoneId?:unknown;address?:unknown;
      patients?:unknown};
    const address=text(body?.address,300);
    const zoneId=(await resolveZone(address,db,body.coverageZoneId))?.zoneId??uuid(body?.coverageZoneId);
    if(!Array.isArray(body.patients)||body.patients.length<2||body.patients.length>10)
      throw new ApiError(400,'Selecciona entre 2 y 10 pacientes');
    const patients=(body.patients as Array<{contactId?:unknown;serviceIds?:unknown}>)
      .map(patient=>({contactId:uuid(patient.contactId),
        serviceIds:Array.isArray(patient.serviceIds)?patient.serviceIds.map(uuid):[]}));
    if(new Set(patients.map(p=>p.contactId)).size!==patients.length||
      patients.some(p=>p.serviceIds.length<1||p.serviceIds.length>20||
        new Set(p.serviceIds).size!==p.serviceIds.length))
      throw new ApiError(400,'Pacientes o exámenes repetidos o faltantes');
    patients.sort((a,b)=>a.contactId.localeCompare(b.contactId));
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const zone=await client.query<{fee_cents:string}>(`SELECT fee_cents::text
        FROM v2_coverage_zones WHERE id=$1 AND active=true`,[zoneId]);
      if(!zone.rowCount) throw new ApiError(409,'Zona fuera de cobertura');
      const fee=Number(zone.rows[0]!.fee_cents);
      if(!validCents(fee)) throw new ApiError(409,'Tarifa no disponible');
      const result=[] as Array<{contactId:string;quoteId:string;serviceTotalCents:number;
        travelShareCents:number;confirmedTotalCents:number}>;
      for(const [index,patient] of patients.entries()){
        const contact=await client.query('SELECT id FROM contacts WHERE id=$1',
          [patient.contactId]);
        if(!contact.rowCount) throw new ApiError(404,'Paciente no encontrado');
        const services=await client.query<{id:string;price_cents:string}>(
          `SELECT s.id,(s.price_cop*100)::bigint::text AS price_cents FROM services s
           JOIN v2_exams e ON e.service_id=s.id AND e.home_eligible=true
           WHERE s.id=ANY($1::uuid[]) AND s.active=true`,[patient.serviceIds]);
        if(services.rowCount!==patient.serviceIds.length)
          throw new ApiError(409,'Examen no habilitado a domicilio');
        const serviceTotal=services.rows.reduce((n,s)=>n+Number(s.price_cents),0);
        const share=Math.floor(fee/patients.length)+(index<fee%patients.length?1:0);
        if(!validCents(serviceTotal+share)) throw new ApiError(409,'Total no disponible');
        const quote=(await client.query<{id:string}>(`INSERT INTO v2_quotes
          (contact_id,modality,coverage_zone_id,home_address,expires_at)
          VALUES($1,'domicilio',$2,$3,now()+interval '30 minutes') RETURNING id`,
          [patient.contactId,zoneId,address])).rows[0]!;
        for(const service of services.rows) await client.query(`INSERT INTO v2_quote_items
          (quote_id,service_id,unit_price_cents) VALUES($1,$2,$3)`,
          [quote.id,service.id,service.price_cents]);
        result.push({contactId:patient.contactId,quoteId:quote.id,
          serviceTotalCents:serviceTotal,travelShareCents:share,
          confirmedTotalCents:serviceTotal+share});
      }
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'v2.home_visit.quotes.prepare','home_visit',NULL,$2)`,
        [actor.id,JSON.stringify({patientCount:result.length,zoneId})]);
      await client.query('COMMIT');
      return {patients:result,travelFeeCents:fee,expiresInMinutes:30};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.post('/v2/home-visits',async(request,reply)=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const body=request.body as {requestId?:unknown;ruleId?:unknown;startsAt?:unknown;
      coverageZoneId?:unknown;address?:unknown;patients?:unknown;confirmed?:unknown};
    const requestId=uuid(body?.requestId),ruleId=uuid(body?.ruleId);
    const address=text(body?.address,300);
    const zoneId=(await resolveZone(address,db,body.coverageZoneId))?.zoneId??uuid(body?.coverageZoneId);
    const startsAt=text(body?.startsAt,40);
    if(body.confirmed!==true||!Array.isArray(body.patients)||
      body.patients.length<2||body.patients.length>10)
      throw new ApiError(400,'Confirma entre 2 y 10 pacientes para la visita');
    const patients=(body.patients as VisitPatient[]).map(patient=>({
      contactId:uuid(patient.contactId),quoteId:uuid(patient.quoteId),
      confirmedTotalCents:patient.confirmedTotalCents
    }));
    if(new Set(patients.map(p=>p.contactId)).size!==patients.length||
      new Set(patients.map(p=>p.quoteId)).size!==patients.length||
      patients.some(p=>!validCents(p.confirmedTotalCents)))
      throw new ApiError(400,'Pacientes, cotizaciones o totales inválidos');
    patients.sort((a,b)=>a.contactId.localeCompare(b.contactId));
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[requestId]);
      const duplicate=await client.query<{id:string}>(
        'SELECT id FROM v2_home_visits WHERE request_id=$1 FOR UPDATE',[requestId]);
      if(duplicate.rowCount){await client.query('COMMIT');return {id:duplicate.rows[0]!.id,duplicate:true};}
      const found=await client.query<Rule>(`SELECT * FROM availability_rules
        WHERE id=$1 AND active=true FOR UPDATE`,[ruleId]);
      const rule=found.rows[0];
      if(!rule||rule.kind!=='domicilio') throw new ApiError(409,'Franja domiciliaria no disponible');
      const start=validateSlot(rule,startsAt);
      const zone=await client.query<{fee_cents:string}>(`SELECT fee_cents::text FROM v2_coverage_zones
        WHERE id=$1 AND active=true FOR UPDATE`,[zoneId]);
      if(!zone.rowCount) throw new ApiError(409,'Zona fuera de cobertura');
      const fee=Number(zone.rows[0]!.fee_cents);
      if(!validCents(fee)) throw new ApiError(409,'Tarifa no disponible');
      const occupied=await client.query<{count:string}>(`SELECT ((SELECT count(*)
        FROM appointments WHERE rule_id=ANY(schedule_rules($1)) AND starts_at<$3 AND ends_at>$2 AND status='confirmed'
          AND v2_home_visit_id IS NULL)
        +(SELECT count(*) FROM v2_home_visits WHERE rule_id=ANY(schedule_rules($1)) AND starts_at<$3 AND ends_at>$2
          AND status='confirmed'))::text AS count`,[ruleId,start,new Date(start.getTime()+rule.slot_minutes*60000)]);
      if(Number(occupied.rows[0]!.count)>=rule.capacity)
        throw new ApiError(409,'La franja domiciliaria está llena');
      const shares=patients.map((_,index)=>Math.floor(fee/patients.length)+
        (index<fee%patients.length?1:0));
      const prepared:Array<{contactId:string;quoteId:string;items:QuoteItem[];
        serviceTotal:number;share:number}>=[];
      for(const [index,patient] of patients.entries()){
        const quote=await client.query<{id:string;home_address:string}>(`SELECT q.id,q.home_address
          FROM v2_quotes q JOIN contacts c ON c.id=q.contact_id
          WHERE q.id=$1 AND q.contact_id=$2 AND q.modality='domicilio'
            AND q.status='draft' AND q.expires_at>now() AND q.coverage_zone_id=$3
            AND q.home_address=$4 FOR UPDATE OF q`,
          [patient.quoteId,patient.contactId,zoneId,address]);
        if(!quote.rowCount) throw new ApiError(409,'Cotización domiciliaria no vigente');
        const items=await client.query<QuoteItem>(`SELECT i.service_id,i.quantity,
          i.unit_price_cents::text,e.home_eligible FROM v2_quote_items i
          JOIN v2_exams e ON e.service_id=i.service_id
          JOIN services s ON s.id=i.service_id AND s.active=true
          WHERE i.quote_id=$1 ORDER BY i.service_id`,[patient.quoteId]);
        if(!items.rowCount||items.rows.some(item=>!item.home_eligible)||
          (rule.service_id&&items.rows.some(item=>item.service_id!==rule.service_id)))
          throw new ApiError(409,'Examen incompatible con domicilio');
        const durations=await client.query<{minutes:string}>(`SELECT
          sum(s.duration_minutes*i.quantity)::text AS minutes FROM v2_quote_items i
          JOIN services s ON s.id=i.service_id WHERE i.quote_id=$1`,[patient.quoteId]);
        if(Number(durations.rows[0]!.minutes)>rule.slot_minutes)
          throw new ApiError(409,'Los exámenes superan la duración de la franja');
        const serviceTotal=items.rows.reduce((sum,item)=>sum+
          Number(item.unit_price_cents)*item.quantity,0);
        if(!validCents(serviceTotal)||serviceTotal+(shares[index] ?? 0)!==Number(patient.confirmedTotalCents))
          throw new ApiError(409,'El total confirmado cambió');
        prepared.push({contactId:patient.contactId,quoteId:patient.quoteId,
          items:items.rows,serviceTotal,share:shares[index]!});
      }
      const end=new Date(start.getTime()+rule.slot_minutes*60000);
      const visit=(await client.query<{id:string}>(`INSERT INTO v2_home_visits
        (request_id,requested_by,rule_id,starts_at,ends_at,coverage_zone_id,
          address,travel_fee_cents)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [requestId,prepared[0]!.contactId,ruleId,start,end,zoneId,address,fee])).rows[0]!;
      for(const patient of prepared){
        const appointment=(await client.query<{id:string}>(`INSERT INTO appointments
          (contact_id,service_id,kind,rule_id,starts_at,ends_at,address,
            v2_home_visit_id,v2_quote_id,v2_coverage_zone_id,consumer_version)
          VALUES($1,$2,'domicilio',$3,$4,$5,$6,$7,$8,$9,2) RETURNING id`,
          [patient.contactId,patient.items[0]!.service_id,ruleId,start,end,address,
            visit.id,patient.quoteId,zoneId])).rows[0]!;
        await client.query(`INSERT INTO v2_home_visit_members
          (visit_id,appointment_id,contact_id,quote_id,service_total_cents,
            travel_share_cents,total_cents) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [visit.id,appointment.id,patient.contactId,patient.quoteId,
            patient.serviceTotal,patient.share,patient.serviceTotal+patient.share]);
        for(const item of patient.items) await client.query(`INSERT INTO v2_appointment_items
          (appointment_id,service_id,quantity,unit_price_cents) VALUES($1,$2,$3,$4)`,
          [appointment.id,item.service_id,item.quantity,item.unit_price_cents]);
        await client.query(`UPDATE v2_quotes SET status='accepted',version=version+1,
          updated_at=now() WHERE id=$1`,[patient.quoteId]);
        await client.query(`INSERT INTO integration_outbox
          (kind,dedupe_key,payload,consumer_version,priority)
          VALUES('calendar.upsert',$1,$2,2,30)`,
          [`v2-visit-calendar:${visit.id}:${appointment.id}`,
            JSON.stringify({appointmentId:appointment.id})]);
      }
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'v2.home_visit.create','home_visit',$2,$3)`,
        [actor.id,visit.id,JSON.stringify({patientCount:prepared.length,travelFeeCents:fee})]);
      await client.query('COMMIT');
      return reply.code(201).send({id:visit.id,duplicate:false,patientCount:prepared.length,
        travelFeeCents:fee,shares:prepared.map(p=>({contactId:p.contactId,
          travelShareCents:p.share,totalCents:p.serviceTotal+p.share}))});
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.get('/v2/home-visits',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion','auxiliar']);
    const visits=await db.query(`SELECT h.id,h.starts_at,h.ends_at,h.address,h.status,
      h.assigned_to,u.display_name AS assigned_name,h.travel_fee_cents::text,
      count(m.appointment_id)::int AS patient_count
      FROM v2_home_visits h LEFT JOIN staff_users u ON u.id=h.assigned_to
      LEFT JOIN v2_home_visit_members m ON m.visit_id=h.id
      WHERE h.starts_at>now()-interval '30 days'
        AND ($1::uuid IS NULL OR h.assigned_to=$1)
      GROUP BY h.id,u.display_name ORDER BY h.starts_at LIMIT 300`,
      [actor.role==='auxiliar'?actor.id:null]);
    return {items:visits.rows};
  });

  app.get('/v2/home-visits/staff',async request=>{
    await requireStaff(request,['administracion','recepcion']);
    const found=await db.query(`SELECT id,display_name FROM staff_users
      WHERE role='auxiliar' AND active=true ORDER BY display_name`);
    return {items:found.rows};
  });

  app.post('/v2/home-visits/:id/assign',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {staffId?:unknown};
    const staffId=body.staffId===null?null:uuid(body.staffId);
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const visit=await client.query<{starts_at:Date;ends_at:Date}>(`SELECT starts_at,ends_at
        FROM v2_home_visits WHERE id=$1 AND status='confirmed' AND starts_at>now()
        FOR UPDATE`,[id]);
      if(!visit.rowCount) throw new ApiError(404,'Visita futura no encontrada');
      if(staffId){
        const staff=await client.query(`SELECT id FROM staff_users WHERE id=$1
          AND role='auxiliar' AND active=true FOR UPDATE`,[staffId]);
        if(!staff.rowCount) throw new ApiError(409,'Auxiliar no disponible');
        const conflict=await client.query(`SELECT 1 FROM v2_home_visits WHERE id<>$1
          AND assigned_to=$2 AND status='confirmed' AND starts_at<$4 AND ends_at>$3`,
          [id,staffId,visit.rows[0]!.starts_at,visit.rows[0]!.ends_at]);
        if(conflict.rowCount) throw new ApiError(409,'Auxiliar ocupado en esa franja');
      }
      await client.query(`UPDATE v2_home_visits SET assigned_to=$2,assigned_by=$3,
        assigned_at=now(),updated_at=now() WHERE id=$1`,[id,staffId,actor.id]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'v2.home_visit.assign','home_visit',$2,$3)`,
        [actor.id,id,JSON.stringify({staffId})]);
      await client.query('COMMIT');
      return {ok:true};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.post('/v2/home-visits/:id/cancel',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion']);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {confirmed?:unknown;reason?:unknown};
    if(body?.confirmed!==true) throw new ApiError(400,'Confirma la cancelación de toda la visita');
    const reason=text(body.reason,300);
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const visit=await client.query<{id:string}>(`SELECT id FROM v2_home_visits
        WHERE id=$1 AND status='confirmed' AND starts_at>now() FOR UPDATE`,[id]);
      if(!visit.rowCount) throw new ApiError(404,'Visita activa no encontrada');
      const members=await client.query<{appointment_id:string}>(`SELECT appointment_id
        FROM v2_home_visit_members WHERE visit_id=$1 ORDER BY appointment_id`,[id]);
      await client.query(`UPDATE v2_home_visits SET status='cancelled',
        assigned_to=NULL,updated_at=now() WHERE id=$1`,[id]);
      await client.query(`UPDATE appointments SET status='cancelled',sync_state='pending',
        consumer_version=2,updated_at=now() WHERE v2_home_visit_id=$1
        AND status='confirmed'`,[id]);
      for(const member of members.rows) await client.query(`INSERT INTO integration_outbox
        (kind,dedupe_key,payload,consumer_version,priority)
        VALUES('calendar.delete',$1,$2,2,30)`,
        [`v2-visit-cancel:${id}:${member.appointment_id}`,
          JSON.stringify({appointmentId:member.appointment_id})]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES($1,'v2.home_visit.cancel','home_visit',$2,$3)`,
        [actor.id,id,JSON.stringify({reason,patientCount:members.rowCount})]);
      await client.query('COMMIT');
      return {cancelled:true,patientCount:members.rowCount,
        message:'La visita se canceló completa. Crear nuevas cotizaciones para reprogramarla.'};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.get('/v2/home-visits/:id/logistics',async request=>{
    const actor=await requireStaff(request,['administracion','recepcion','auxiliar']);
    const id=uuid((request.params as {id:string}).id);
    const found=await db.query<{assigned_to:string|null}>(`SELECT assigned_to FROM v2_home_visits
      WHERE id=$1`,[id]);
    if(!found.rowCount) throw new ApiError(404,'Visita no encontrada');
    if(actor.role==='auxiliar'&&found.rows[0]!.assigned_to!==actor.id)
      throw new ApiError(403,'Visita asignada a otro auxiliar');
    const detail=await db.query(`SELECT h.id,h.starts_at,h.ends_at,h.address,
      z.municipality,z.neighborhood,count(m.appointment_id)::int AS patient_count
      FROM v2_home_visits h JOIN v2_coverage_zones z ON z.id=h.coverage_zone_id
      JOIN v2_home_visit_members m ON m.visit_id=h.id WHERE h.id=$1
      GROUP BY h.id,z.municipality,z.neighborhood`,[id]);
    await db.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id)
      VALUES($1,'v2.home_visit.logistics.read','home_visit',$2)`,[actor.id,id]);
    return detail.rows[0];
  });
};
