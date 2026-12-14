import type { FastifyPluginAsync } from 'fastify';
import { randomInt } from 'node:crypto';
import { db } from '../db.js';
import { ApiError, requireWorkflow, uuid } from '../security.js';
import { bookAppointment, findAvailability, rescheduleAppointment } from './appointments.js';
import {catalogReferences,searchCatalogReferences} from './v2-catalog-reference.js';

const greeting = 'Buen día, te saludamos de SAINSA IPS. ¿En qué podemos ayudarte el día de hoy?';
const normalized = (value: string) => value.toLocaleLowerCase('es-CO').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const has = (value: string, expression: RegExp) => expression.test(value);

type Intent = 'greeting'|'human_handoff'|'emergency'|'appointment_query'|
  'appointment_reschedule'|'appointment_cancel'|'onsite_booking'|'home_booking'|
  'results_query'|'exam_search'|'faq'|'unknown';
const allowedIntents = new Set<Intent>(['greeting','human_handoff','emergency','appointment_query',
  'appointment_reschedule','appointment_cancel','onsite_booking','home_booking',
  'results_query','exam_search','faq','unknown']);

export function classifyV2(value: string): Intent[] {
  const input = normalized(value);
  const intents: Intent[] = [];
  if (has(input,/\b(urgencia|emergencia|no puedo respirar|dolor fuerte en el pecho|inconsciente)\b/)) return ['emergency'];
  if (has(input,/\b(interpreta|interpretar|diagnostico|que significa mi resultado|debo suspender|medicamento)\b/))
    return ['human_handoff'];
  if (has(input,/\b(mi|tengo|me salio)\b/) &&
      has(input,/\b(hemoglobina|glucemia|positivo|negativo)\b/)) return ['human_handoff'];
  if (has(input,/\b(asesor|humano|persona|recepcion|queja)\b/)) intents.push('human_handoff');
  if (has(input,/\b(reprogram\w*|cambiar|mover|aplazar|otra fecha|otro dia|otra hora)\b/) && has(input,/\b(cita|reserva|agend\w*|turno|mover|reprogram\w*)\b/)) intents.push('appointment_reschedule');
  else if (has(input,/\b(cancelar|anular)\b/) && has(input,/\b(cita|reserva|agend|turno)\b/)) intents.push('appointment_cancel');
  else if (has(input,/\b(mi cita|mis citas|cita que tengo|cuando es mi cita)\b/)) intents.push('appointment_query');
  else if (has(input,/\b(agendar|reservar|quiero una cita|necesito una cita|cita para)\b/))
    intents.push(has(input,/\b(domicilio|casa)\b/)?'home_booking':'onsite_booking');
  if (has(input,/\b(resultado|pdf|informe)\b/)) intents.push('results_query');
  if (has(input,/\b(precio|costo|tarifa|cuanto cuesta|cuanto vale|cotiz\w*|examen(?:es)?|hemogramas?|glucosa|creatinina|paquetes?|electrocardiogramas?|laboratorio clinico)\b/)) intents.push('exam_search');
  if (has(input,/\b(horario|sede|ubicacion|direccion|medio de pago|convenio|preparacion)\b/)) intents.push('faq');
  if (!intents.length && has(input,/^(hola|buenos dias|buen dia|buenas|buenas tardes|saludos)[!., ]*$/)) intents.push('greeting');
  return intents.length ? intents : ['unknown'];
}

type AiHint = {intents?:unknown; entities?:unknown};
function validatedHint(value: unknown): Intent[] | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400,'Clasificación inválida');
  const hint=value as AiHint;
  if (!Array.isArray(hint.intents) || hint.intents.length<1 || hint.intents.length>4 ||
      hint.intents.some(item=>typeof item!=='string'||!allowedIntents.has(item as Intent))) {
    throw new ApiError(400,'Intenciones no permitidas');
  }
  if (hint.entities !== undefined && (!hint.entities || typeof hint.entities!=='object' ||
      Array.isArray(hint.entities) || JSON.stringify(hint.entities).length>1000)) {
    throw new ApiError(400,'Entidades inválidas');
  }
  return [...new Set(hint.intents as Intent[])];
}

function bogotaDate(value: Date): string {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
}
function dateFromMessage(value: string): string | null {
  const input=normalized(value);
  if (/\bmanana\b/.test(input)) return bogotaDate(new Date(Date.now()+86400000));
  const iso=input.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return iso[0];
  const dayNames=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];
  const day=dayNames.findIndex(name=>new RegExp(`\\b${name}\\b`).test(input));
  if (day>=0) {
    const current=new Date();
    const today=bogotaDate(current);
    const weekday=new Date(`${today}T12:00:00Z`).getUTCDay();
    let offset=(day-weekday+7)%7;
    if (offset===0) offset=7;
    return bogotaDate(new Date(current.getTime()+offset*86400000));
  }
  return null;
}

type State = {current_intent:string|null;conversation_stage:string;appointment_id:string|null;
  requested_date:string|Date|null;pending_intents:string[];state_version:string;
  selected_services:string[];selected_modality:'sede'|'domicilio'|null;selected_location:string|null;
  pending_confirmation:Record<string,unknown>|null;quote_id:string|null;last_topic:Topic|null};
type Topic={kind:'catalog'|'appointment'|'location'|'results'|'faq';label:string;
  serviceIds?:string[];references?:Array<{name:string;documentId:string;kind:'exam'|'service'}>;
  appointmentId?:string};
const compact=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLocaleLowerCase('es-CO').replace(/[^a-z0-9]+/g,' ').trim();
const followup=(value:string)=>/^(?:y )?(?:cuanto(?: cuesta| vale)?|el precio|la tarifa|lo hacen(?: a domicilio)?|la hacen(?: a domicilio)?|lo ofrecen|a domicilio|en domicilio|la preparacion|que preparacion|a que hora|que horario|donde queda|cual es la direccion)$/.test(compact(value));

export const v2OrchestratorRoutes: FastifyPluginAsync = async app => {
  app.post('/integration/v2/messages/:id/respond',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=(request.body??{}) as {claimToken?:unknown;ai?:unknown;context?:unknown};
    const token=uuid(body.claimToken);
    const hint=validatedHint(body.ai);
    const context=body.context&&typeof body.context==='object'&&!Array.isArray(body.context)
      ? body.context as Record<string,unknown>:{};
    if(JSON.stringify(context).length>500) throw new ApiError(400,'Contexto excesivo');
    const knowledgeSourceId=context.knowledgeSourceId?uuid(context.knowledgeSourceId):null;
    const catalogServiceId=context.catalogServiceId?uuid(context.catalogServiceId):null;
    if(context.catalogCandidateIds!==undefined&&
      (!Array.isArray(context.catalogCandidateIds)||context.catalogCandidateIds.length>3))
      throw new ApiError(400,'Candidatos de catálogo inválidos');
    const catalogCandidateIds=Array.isArray(context.catalogCandidateIds)
      ? context.catalogCandidateIds.map(uuid):[];
    if(context.catalogAmbiguous!==undefined&&typeof context.catalogAmbiguous!=='boolean')
      throw new ApiError(400,'Ambigüedad inválida');
    if(context.catalogNotFound!==undefined&&typeof context.catalogNotFound!=='boolean')
      throw new ApiError(400,'Resultado de catálogo inválido');
    const catalogAmbiguous=context.catalogAmbiguous===true;
    const catalogNotFound=context.catalogNotFound===true;
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const message=await client.query<{conversation_id:string;body:string;metadata:Record<string,unknown>}>(
        `SELECT conversation_id,body,metadata FROM messages WHERE id=$1 AND direction='inbound'
           AND consumer_version=2 AND processing_status='processing' AND processing_token=$2
           AND processing_locked_until>now() FOR UPDATE`,[id,token]);
      if (!message.rowCount) throw new ApiError(409,'Mensaje ya procesado o reclamo vencido');
      const current=message.rows[0]!;
      const conversation=await client.query<{contact_id:string;mode:string;phone_e164:string}>(
        `SELECT v.contact_id,v.mode,c.phone_e164 FROM conversations v JOIN contacts c ON c.id=v.contact_id
         WHERE v.id=$1 FOR UPDATE OF v`,[current.conversation_id]);
      const person=conversation.rows[0]!;
      if (person.mode==='human') {
        await client.query(`UPDATE messages SET processing_status='human',processing_token=NULL,
          processing_locked_until=NULL,processed_at=now() WHERE id=$1`,[id]);
        await client.query('COMMIT');
        return {status:'HUMAN_PAUSED',queued:false};
      }
      await client.query(`INSERT INTO conversation_state(conversation_id,contact_id)
        VALUES($1,$2) ON CONFLICT(conversation_id) DO NOTHING`,[current.conversation_id,person.contact_id]);
      const state=(await client.query<State>(`SELECT current_intent,conversation_stage,appointment_id,
        requested_date,pending_intents,state_version,selected_services,selected_modality,
        selected_location,pending_confirmation,quote_id,last_topic
        FROM conversation_state WHERE conversation_id=$1 FOR UPDATE`,
        [current.conversation_id])).rows[0]!;
      const input=normalized(current.body);
      let topic=state.last_topic;
      const resetTopic=/\b(olvida lo anterior|empecemos de nuevo|empezar de nuevo|nuevo tema)\b/.test(input);
      if(resetTopic) topic=null;
      const direct=classifyV2(current.body);
      let intents=hint??direct;
      if(resetTopic) intents=['greeting'];
      if (['greeting','emergency','human_handoff','appointment_reschedule','appointment_cancel',
        'onsite_booking','home_booking','exam_search'].includes(direct[0]!)&&!resetTopic)
        intents=direct;
      const code=input.match(/^([0-9]{6})(?:\s+(.+))?$/);
      if (code) intents=['appointment_query'];
      const resultReply=/^(si|sí|enviar|envialos|enviamelos|quiero mis resultados|recibir resultados)$/.test(input);
      if(intents[0]==='unknown'&&!resetTopic&&
          searchCatalogReferences(current.body,await catalogReferences(client),1).length)
        intents=['exam_search'];
      // An explicit new request supersedes an old scheduling state. A date-only follow-up
      // continues the current rescheduling task without reasking for the service.
      if (intents[0]==='unknown' && state.current_intent==='appointment_reschedule' &&
          dateFromMessage(current.body)) intents=['appointment_reschedule'];
      const suspendedBooking=state.pending_intents.find(intent=>
        intent==='onsite_booking'||intent==='home_booking') as Intent|undefined;
      if(intents[0]==='unknown'&&suspendedBooking&&dateFromMessage(current.body))
        intents=[suspendedBooking];
      if (intents[0]==='unknown' && state.current_intent==='exam_search' &&
          dateFromMessage(current.body)) intents=['exam_search'];
      if (intents[0]==='unknown' && state.current_intent==='exam_search' &&
          /\b(agrega|agregale|anade|quitale|quita|elimina)\b/.test(input))
        intents=['exam_search'];
      if (intents[0]==='unknown'&&topic&&followup(current.body))
        intents=[topic.kind==='catalog'?'exam_search':topic.kind==='location'||topic.kind==='faq'
          ?'faq':topic.kind==='results'?'results_query':'appointment_query'];
      if (intents[0]==='unknown' && ['onsite_booking','home_booking'].includes(state.current_intent??''))
        intents=[state.current_intent as Intent];
      if (['onsite_booking','home_booking'].includes(state.current_intent??'') &&
          ['exam_search','faq'].includes(intents[0]!) && !/\b(precio|cuanto cuesta|horario|preparacion)\b/.test(input))
        intents=[state.current_intent as Intent];
      let response='';
      let nextIntent:Intent=intents[0]!;
      const pausedBooking=(state.current_intent==='onsite_booking'||
        state.current_intent==='home_booking')&&
        ['exam_search','faq'].includes(nextIntent)&&
        /\b(precio|cuanto cuesta|horario|preparacion)\b/.test(input);
      let stage='idle';
      let appointmentId=state.appointment_id;
      let requestedDate: string|null=null;
      let selectedServices=state.selected_services??[];
      if(nextIntent==='exam_search'&&topic?.kind!=='catalog'&&
          !['onsite_booking','home_booking'].includes(state.current_intent??'')&&
          !suspendedBooking) selectedServices=[];
      let selectedModality=state.selected_modality;
      let selectedLocation=state.selected_location;
      let pendingConfirmation=state.pending_confirmation;
      let quoteId=state.quote_id;
      let catalogCandidates:Array<{id:string;name:string}>=[];
      let referenceMatches:ReturnType<typeof searchCatalogReferences>=[];
      if (/\bdomicilio|en mi casa|a mi casa\b/.test(input)) selectedModality='domicilio';
      else if (/\bsede|presencial\b/.test(input)) selectedModality='sede';
      if (intents.some(intent=>['exam_search','onsite_booking','home_booking'].includes(intent))) {
        const matchedService=await client.query<{id:string;name:string}>(
          `SELECT DISTINCT s.id,s.name FROM services s
           LEFT JOIN v2_exam_synonyms y ON y.exam_id=s.id
           WHERE s.active=true AND (position(lower(s.name) in $1)>0 OR
             (y.synonym IS NOT NULL AND position(lower(y.synonym) in $1)>0)
             OR (s.id=$2 AND EXISTS(SELECT 1 FROM v2_exams e WHERE e.service_id=s.id)))
           ORDER BY s.name LIMIT 20`,[input,catalogServiceId]);
        catalogCandidates=matchedService.rows;
        if(!matchedService.rowCount&&nextIntent==='exam_search')
          referenceMatches=searchCatalogReferences(current.body,await catalogReferences(client),3);
        if(!matchedService.rowCount&&!referenceMatches.length&&topic?.kind==='catalog'&&
            followup(current.body)){
          const references=await catalogReferences(client);
          referenceMatches=(topic.references??[]).flatMap(saved=>{
            const valid=references.find(ref=>ref.documentId===saved.documentId&&
              ref.name===saved.name&&ref.kind===saved.kind);
            return valid?[{reference:valid,score:1}]:[];
          }).slice(0,3);
          if(!referenceMatches.length&&topic.serviceIds?.length){
            const active=await client.query<{id:string;name:string}>(
              `SELECT id,name FROM services WHERE active=true AND id=ANY($1::uuid[]) ORDER BY name`,
              [topic.serviceIds]);
            catalogCandidates=active.rows;
            selectedServices=active.rows.map(row=>row.id);
          }
          if(!referenceMatches.length&&!catalogCandidates.length) topic=null;
        }
        if(catalogAmbiguous&&catalogCandidates.length<2&&catalogCandidateIds.length>1){
          const alternatives=await client.query<{id:string;name:string}>(
            `SELECT id,name FROM services WHERE id=ANY($1::uuid[]) AND active=true
             ORDER BY name`,[catalogCandidateIds]);
          catalogCandidates=alternatives.rows;
        }
        if (matchedService.rowCount&&!(catalogAmbiguous&&
          !/\b(y|mas|tambien)\b|,|\+/.test(input))) {
          const ids=matchedService.rows.map(row=>row.id);
          selectedServices=/\b(quita|quitale|elimina|sin)\b/.test(input)
            ? selectedServices.filter(item=>!ids.includes(item))
            : /\b(tambien|ademas|agrega|agregale|anade|anadele|y el|y la)\b/.test(input)
              ? [...new Set([...selectedServices,...ids])]:ids;
        }
      }
      if (nextIntent==='emergency') {
        response='Si se trata de una urgencia médica, comunícate de inmediato con la línea de emergencias o acude al servicio de urgencias más cercano.';
      } else if (resultReply && process.env.SAINSA_V2_RESULTS_ENABLED==='true'&&
          process.env.SAINSA_RESULT_TEMPLATE) {
        const notice=await client.query<{id:string}>(`SELECT n.id FROM result_notices n
          JOIN contacts c ON c.id=n.contact_id WHERE c.id=$1 AND n.consumer_version=2
          AND n.state='notified' AND n.notified_at>now()-interval '7 days'
          AND c.identity_verified_at IS NOT NULL AND c.email IS NOT NULL
          AND c.consent_form_date IS NOT NULL AND c.consent_verified_at IS NOT NULL
          ORDER BY n.notified_at DESC LIMIT 1 FOR UPDATE OF n`,[person.contact_id]);
        if (!notice.rowCount) response='No encuentro un aviso vigente de resultados para este celular. Te comunicamos con Recepción si necesitas ayuda.';
        else {
          const noticeId=notice.rows[0]!.id;
          const files=await client.query<{file_id:string}>(`SELECT nf.file_id FROM result_notice_files nf
            JOIN result_files f ON f.id=nf.file_id WHERE nf.notice_id=$1 AND f.contact_id=$2
            AND f.protected_confirmed=true ORDER BY nf.file_id`,[noticeId,person.contact_id]);
          if (!files.rowCount) throw new ApiError(409,'Aviso sin PDF autorizados');
          await client.query(`UPDATE result_notices SET state='requested',requested_at=now() WHERE id=$1`,[noticeId]);
          for (const file of files.rows) await client.query(`INSERT INTO integration_outbox
            (kind,dedupe_key,payload,consumer_version,priority)
            VALUES('whatsapp.document',$1,$2,2,25) ON CONFLICT(dedupe_key) DO NOTHING`,
            [`v2-result-document:${noticeId}:${file.file_id}`,JSON.stringify({noticeId,
              fileId:file.file_id,to:person.phone_e164})]);
          response=`Recibimos tu solicitud. Enviaremos ${files.rowCount} PDF protegido${files.rowCount===1?'':'s'} por este chat.`;
          nextIntent='results_query';
          await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
            VALUES(NULL,'result.notice.v2.request','result_notice',$1,$2)`,
            [noticeId,JSON.stringify({messageId:id,fileCount:files.rowCount})]);
        }
      } else if (state.conversation_stage==='cancel_confirmation' &&
        input==='confirmo cancelar' && state.appointment_id) {
        const changed=await client.query(`UPDATE appointments SET status='cancelled',sync_state='pending',
          consumer_version=2,updated_at=now() WHERE id=$1 AND contact_id=$2
          AND status='confirmed' AND starts_at>now()
          AND v2_home_visit_id IS NULL
          AND updated_at=$3 RETURNING id`,[state.appointment_id,person.contact_id,
          pendingConfirmation?.appointmentVersion]);
        if (!changed.rowCount) throw new ApiError(409,'La cita cambió; solicita una nueva confirmación');
        await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
          VALUES('calendar.delete',$1,$2,2,30)`,[`v2-calendar-delete:${id}`,
          JSON.stringify({appointmentId:state.appointment_id})]);
        await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
          VALUES(NULL,'appointment.cancel.v2','appointment',$1,$2)`,
          [state.appointment_id,JSON.stringify({messageId:id})]);
        response='Tu cita fue cancelada. Si necesitas agendar otra, escríbenos por este chat.';
        pendingConfirmation=null;
        appointmentId=null;
        nextIntent='appointment_cancel';
      } else if (nextIntent==='human_handoff') {
        await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,updated_at=now() WHERE id=$1`,
          [current.conversation_id]);
        await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
          VALUES('staff.notification',$1,$2,2,20) ON CONFLICT(dedupe_key) DO NOTHING`,
          [`v2-handoff-message:${id}`,JSON.stringify({conversationId:current.conversation_id,
            reason:/\b(interpreta|interpretar|diagnostico|medicamento)\b/.test(input)
              ?'clinical_special':'requested'})]);
        response='Te comunicamos con nuestro equipo de Recepción. Te responderán por este mismo chat.';
      } else if (code) {
        const offered=await client.query<{id:string;contact_id:string;appointment_id:string|null;
          appointment_version_text:string|null;service_id:string|null;rule_id:string;starts_at:Date;
          address:string|null;fulfilled_appointment_id:string|null;kind:string}>(
          `SELECT o.*,o.appointment_version::text AS appointment_version_text,r.kind
           FROM appointment_offers o JOIN availability_rules r ON r.id=o.rule_id
           WHERE o.code=$1 AND o.conversation_id=$2 AND o.contact_id=$3
             AND o.consumer_version=2 AND o.expires_at>now() FOR UPDATE OF o`,
          [code[1],current.conversation_id,person.contact_id]);
        const offer=offered.rows[0];
        if (!offer) response='Ese código venció o no corresponde a tus cupos. Solicita nuevos horarios.';
        else if (offer.fulfilled_appointment_id) response='Tu cita ya está confirmada. No se creó una reserva adicional.';
        else {
          let bookedId:string;
          if (offer.appointment_id) {
            const valid=await client.query(`SELECT id FROM appointments WHERE id=$1 AND contact_id=$2
              AND status='confirmed' AND v2_home_visit_id IS NULL AND updated_at=$3 FOR UPDATE`,
              [offer.appointment_id,person.contact_id,offer.appointment_version_text]);
            if (!valid.rowCount) throw new ApiError(409,'La cita cambió; solicita nuevos cupos');
            await rescheduleAppointment(offer.appointment_id,offer.rule_id,
              offer.starts_at.toISOString(),null,client,2);
            bookedId=offer.appointment_id;
          } else {
            const created=await bookAppointment({contactId:person.contact_id,serviceId:offer.service_id,
              ruleId:offer.rule_id,startsAt:offer.starts_at.toISOString(),address:offer.address},null,client,2);
            bookedId=created.id;
          }
          appointmentId=bookedId;
          await client.query(`UPDATE appointment_offers SET redeemed_at=now(),fulfilled_appointment_id=$2
            WHERE id=$1`,[offer.id,bookedId]);
          await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE conversation_id=$1
            AND consumer_version=2 AND id<>$2 AND redeemed_at IS NULL`,[current.conversation_id,offer.id]);
          response=`Tu cita quedó ${offer.appointment_id?'reprogramada':'confirmada'} para ${offer.starts_at.toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'})}.`;
          await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
            VALUES(NULL,$1,'appointment',$2,$3)`,[offer.appointment_id?'appointment.reschedule.v2':
            'appointment.create.v2',bookedId,JSON.stringify({offerId:offer.id,messageId:id})]);
        }
      } else if (nextIntent==='greeting') {
        if(topic?.kind==='catalog'){
          const references=await catalogReferences(client);
          const valid=(topic.references??[]).some(saved=>references.some(ref=>
            ref.documentId===saved.documentId&&ref.name===saved.name&&ref.kind===saved.kind));
          const services=topic.serviceIds?.length?await client.query(
            'SELECT 1 FROM services WHERE active=true AND id=ANY($1::uuid[]) LIMIT 1',
            [topic.serviceIds]):null;
          if(!valid&&!services?.rowCount) topic=null;
        }
        if(topic?.kind==='appointment'&&topic.appointmentId){
          const valid=await client.query(`SELECT 1 FROM appointments WHERE id=$1 AND contact_id=$2
            AND status='confirmed' AND starts_at>now()`,[topic.appointmentId,person.contact_id]);
          if(!valid.rowCount) topic=null;
        }
        if(topic?.kind==='location'){
          const valid=await client.query('SELECT 1 FROM locations WHERE active=true LIMIT 1');
          if(!valid.rowCount) topic=null;
        }
        response=topic?`${greeting} ¿Seguimos con ${topic.label}?`:greeting;
      } else if (['appointment_query','appointment_reschedule','appointment_cancel'].includes(nextIntent)) {
        const bookings=await client.query<{id:string;kind:string;starts_at:Date;name:string|null;
          service_id:string|null;location_id:string|null;appointment_version:string;
          v2_home_visit_id:string|null}>(
          `SELECT a.id,a.kind,a.starts_at,a.service_id,a.location_id,a.v2_home_visit_id,
            a.updated_at::text AS appointment_version,s.name
           FROM appointments a LEFT JOIN services s ON s.id=a.service_id
           WHERE a.contact_id=$1 AND a.status='confirmed' AND a.starts_at>now()
           ORDER BY a.starts_at LIMIT 10`,[person.contact_id]);
        if (!bookings.rowCount) {
          appointmentId=null;
          response='No encuentro citas futuras asociadas a este celular. Si necesitas ayuda, te comunicamos con Recepción.';
        } else if (bookings.rowCount>1 && !appointmentId) {
          stage='select_appointment';
          response='Tienes varias citas próximas. Indícame cuál quieres gestionar: '+bookings.rows.map((row,index)=>
            `${index+1}. ${row.starts_at.toLocaleString('es-CO',{timeZone:'America/Bogota'})}`).join('; ');
        } else {
          const target=bookings.rows.find(row=>row.id===appointmentId)??bookings.rows[0]!;
          appointmentId=target.id;
          const when=target.starts_at.toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'});
          if (nextIntent==='appointment_query') response=`Tu cita de ${target.name??'laboratorio'} está programada para ${when}.`;
          else if (target.v2_home_visit_id) {
            response='Esta cita pertenece a una visita compartida. Recepción debe revisar el cambio con todos los pacientes y recalcular el desplazamiento antes de confirmarlo.';
            stage='shared_visit_handoff';
            await client.query(`UPDATE conversations SET mode='human',updated_at=now() WHERE id=$1`,
              [current.conversation_id]);
            await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
              consumer_version,priority) VALUES('staff.notification',$1,$2,2,20)
              ON CONFLICT(dedupe_key) DO NOTHING`,
              [`v2-shared-visit:${id}`,JSON.stringify({conversationId:current.conversation_id})]);
          } else if (nextIntent==='appointment_cancel') {
            stage='cancel_confirmation';
            response=`Encontré tu cita del ${when}. Para cancelarla, responde «confirmo cancelar».`;
            pendingConfirmation={appointmentVersion:target.appointment_version};
          } else {
            requestedDate=dateFromMessage(current.body);
            stage=requestedDate?'reschedule_offer':'reschedule_date';
            if (requestedDate) {
              const available=await findAvailability({kind:target.kind,date:requestedDate,
                serviceId:target.service_id??undefined,locationId:target.location_id??undefined});
              const slots=(available.items as Array<{rule_id:string;starts_at:Date}>).slice(0,5);
              const lines:string[]=[];
              for (const slot of slots) {
                const offerCode=String(randomInt(100000,1000000));
                await client.query(`INSERT INTO appointment_offers(code,contact_id,conversation_id,
                  appointment_id,appointment_version,service_id,rule_id,starts_at,consumer_version)
                  VALUES($1,$2,$3,$4,(SELECT updated_at FROM appointments WHERE id=$4),
                    (SELECT service_id FROM appointments WHERE id=$4),$5,$6,2)`,
                  [offerCode,person.contact_id,current.conversation_id,target.id,
                  slot.rule_id,slot.starts_at]);
                lines.push(`${new Date(slot.starts_at).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'short',timeStyle:'short'})}: ${offerCode}`);
              }
              response=lines.length?`Tu cita actual es el ${when}. Cupos para ${requestedDate}:\n${lines.join('\n')}\nResponde con un código para confirmar el cambio. Tu cita original sigue vigente hasta entonces.`:
                `No hay cupos disponibles para ${requestedDate}. Tu cita original sigue vigente. Indícame otra fecha.`;
            } else response=`Encontré tu cita del ${when}. ¿Para qué nueva fecha quieres cambiarla?`;
          }
        }
      } else if (nextIntent==='results_query') {
        response='Podemos consultar la disponibilidad de tus resultados. Si recibiste un aviso de resultados listos, responde a ese aviso para solicitar los PDF protegidos.';
      } else if (nextIntent==='onsite_booking'||nextIntent==='home_booking') {
        const kind=nextIntent==='home_booking'?'domicilio':'sede';
        selectedModality=kind;
        // PostgreSQL DATE arrives as a Date with the default pg parser. Keep the
        // original calendar day when a later message supplies only the address.
        requestedDate=dateFromMessage(current.body)??(state.requested_date instanceof Date
          ?state.requested_date.toISOString().slice(0,10):state.requested_date);
        let homeAddress:string|null=null;
        let coverageZoneId:string|null=null;
        if (!selectedServices.length) {
          stage='select_service';response='¿Qué examen o paquete necesitas para la cita?';
        } else if (!requestedDate) {
          stage='booking_date';response='¿Para qué fecha deseas la cita?';
        } else {
          if (kind==='sede'&&!selectedLocation) {
            const locations=await client.query<{id:string;name:string}>(
              `SELECT id,name FROM locations WHERE active=true ORDER BY name LIMIT 10`);
            if(locations.rowCount===1) selectedLocation=locations.rows[0]!.id;
            else {
              const choice=locations.rows.find(x=>input.includes(normalized(x.name)));
              if(choice) selectedLocation=choice.id;
              else {stage='select_location';response=`¿En qué sede deseas la cita? ${locations.rows.map(x=>x.name).join(', ')}.`;}
            }
          }
          if(kind==='domicilio') {
            const parts=current.body.split(',').map(part=>part.trim());
            if(parts.length>=3){
              const coverage=await client.query<{id:string}>(`SELECT z.id FROM v2_coverage_zones z
                JOIN v2_exams e ON e.service_id=$3 AND e.home_eligible=true
                WHERE lower(z.municipality)=lower($1) AND lower(z.neighborhood)=lower($2)
                  AND z.active=true`,[parts[0],parts[1],selectedServices[0]]);
              if(coverage.rowCount){coverageZoneId=coverage.rows[0]!.id;homeAddress=parts.slice(2).join(', ');}
              else response='Esa zona o examen no está habilitado para domicilio. Podemos buscar atención en sede.';
            } else {stage='coverage_address';
              response='Para validar cobertura, indícame municipio, barrio y dirección separados por comas. La cita no se confirma hasta verificar la zona y el cupo.';}
          }
          if(!response) {
            const available=await findAvailability({kind,date:requestedDate,
              serviceId:selectedServices[0],locationId:selectedLocation??undefined});
            const slots=(available.items as Array<{rule_id:string;starts_at:Date}>).slice(0,5);
            const lines:string[]=[];
            for(const slot of slots){
              let offerCode='';
              for(let retry=0;retry<5;retry++){
                offerCode=String(randomInt(100000,1000000));
                try {
                  await client.query('SAVEPOINT v2_offer_code');
                  await client.query(`INSERT INTO appointment_offers(code,contact_id,conversation_id,
                    service_id,rule_id,starts_at,address,coverage_zone_id,consumer_version)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8,2)`,
                    [offerCode,person.contact_id,current.conversation_id,selectedServices[0],
                    slot.rule_id,slot.starts_at,homeAddress,coverageZoneId]);
                  await client.query('RELEASE SAVEPOINT v2_offer_code');break;
                } catch(error){
                  await client.query('ROLLBACK TO SAVEPOINT v2_offer_code');
                  if((error as {code?:string}).code!=='23505'||retry===4) throw error;
                }
              }
              lines.push(`${new Date(slot.starts_at).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'short',timeStyle:'short'})}: ${offerCode}`);
            }
            stage=lines.length?'booking_offer':'booking_date';
            response=lines.length?`Cupos disponibles:\n${lines.join('\n')}\nResponde con el código de 6 dígitos para confirmar.`:
              'No hay cupos para esa fecha. Indícame otra fecha.';
          }
        }
      } else if (nextIntent==='exam_search') {
        requestedDate=dateFromMessage(current.body);
        if(referenceMatches.length&&!catalogCandidates.length){
          const names=referenceMatches.map(item=>item.reference.name);
          response=names.length>1
            ? /\b(hacen|ofrecen|realizan)\b/.test(input)&&
                !/\b(precio|costo|tarifa|cuanto)\b/.test(input)
              ? `Sí, el catálogo publicado incluye: ${names.join('; ')}. Recepción puede confirmar la disponibilidad actual de cada opción.`
              : `Encontré estas referencias en el catálogo publicado: ${names.join('; ')}. ¿Cuál necesitas? La tarifa y disponibilidad deben confirmarse con Recepción.`
            : /\bdomicilio\b/.test(input)
              ? `${names[0]} figura en el catálogo publicado. Recepción debe confirmar si está disponible a domicilio.`
              : /\bpreparacion\b/.test(input)
                ? `${names[0]} figura en el catálogo publicado. No tengo una preparación aprobada para indicarte; Recepción puede confirmarla.`
                : /\b(hacen|ofrecen|realizan)\b/.test(input)
                  ? `${names[0]} figura en el catálogo publicado. Recepción puede confirmar su disponibilidad actual y tarifa.`
                  : `Encontré ${names[0]} en el catálogo publicado. Su tarifa está pendiente de confirmación por Recepción.`;
          stage=names.length>1?'select_service':'idle';
          selectedServices=[];
          topic={kind:'catalog',label:/hemogramas?/.test(input)?'tu consulta sobre el hemograma':
            `tu consulta sobre ${names[0]!.slice(0,100)}`,
            references:referenceMatches.map(item=>item.reference)};
        } else if(catalogAmbiguous&&!/\b(y|mas|tambien)\b|,|\+/.test(input)&&
          catalogCandidates.length>1){
          stage='select_service';
          response=`Encontré varias opciones: ${catalogCandidates.slice(0,3)
            .map(row=>row.name).join(', ')}. ¿Cuál necesitas?`;
          topic={kind:'catalog',label:'tu consulta sobre exámenes',
            serviceIds:catalogCandidates.slice(0,3).map(row=>row.id)};
        } else if(catalogNotFound&&!catalogCandidates.length&&!selectedServices.length){
          response='No encuentro ese examen en el catálogo aprobado. Te comunico con Recepción para confirmarlo.';
          await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,
            updated_at=now() WHERE id=$1`,[current.conversation_id]);
          await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
            consumer_version,priority) VALUES('staff.notification',$1,$2,2,20)
            ON CONFLICT(dedupe_key) DO NOTHING`,[`v2-no-service:${id}`,
            JSON.stringify({conversationId:current.conversation_id,reason:'no_service'})]);
          nextIntent='human_handoff';
        } else if (!selectedServices.length) {
          stage='select_service';
          response='Claro. ¿Qué examen o paquete necesitas?';
        } else {
          topic={kind:'catalog',label:`tu consulta sobre ${catalogCandidates.length===1
            ?catalogCandidates[0]!.name:'exámenes'}`,
            serviceIds:selectedServices.slice(0,20)};
          const services=await client.query<{id:string;name:string;price_cents:string;is_test:boolean}>(
            `SELECT id,name,(price_cop*100)::bigint::text AS price_cents,is_test FROM services
             WHERE id=ANY($1::uuid[]) AND active=true ORDER BY name`,[selectedServices]);
          if (services.rows.length!==selectedServices.length) {
            response='Uno de los exámenes ya no está disponible. Indícame cuáles deseas cotizar.';
          } else if (services.rows.some(row=>row.is_test)) {
            const names=services.rows.map(row=>row.name).join(', ');
            response=/\bdomicilio\b/.test(input)
              ? `${names} figura en el catálogo. Recepción debe confirmar si está disponible a domicilio.`
              : /\bpreparacion\b/.test(input)
                ? `${names} figura en el catálogo. No tengo una preparación aprobada para indicarte; Recepción puede confirmarla.`
                : /\b(hacen|ofrecen|realizan)\b/.test(input)
                  ? `${names} figura en el catálogo. Recepción puede confirmar su disponibilidad actual y tarifa.`
                  : `Encontré ${names}. La tarifa está pendiente de confirmación; Recepción puede indicarte el valor vigente.`;
          } else {
            const existing=quoteId?await client.query(`SELECT id FROM v2_quotes WHERE id=$1
              AND contact_id=$2 AND status='draft' AND expires_at>now() FOR UPDATE`,
              [quoteId,person.contact_id]):null;
            if(!existing?.rowCount) {
              const created=await client.query<{id:string}>(`INSERT INTO v2_quotes
                (contact_id,conversation_id,modality) VALUES($1,$2,$3) RETURNING id`,
                [person.contact_id,current.conversation_id,selectedModality??'sede']);
              quoteId=created.rows[0]!.id;
            }
            for(const row of services.rows) await client.query(`INSERT INTO v2_quote_items
              (quote_id,service_id,unit_price_cents) VALUES($1,$2,$3)
              ON CONFLICT(quote_id,service_id) DO NOTHING`,[quoteId,row.id,row.price_cents]);
            await client.query(`DELETE FROM v2_quote_items WHERE quote_id=$1
              AND NOT(service_id=ANY($2::uuid[]))`,[quoteId,selectedServices]);
            const total=services.rows.reduce((sum,row)=>sum+Number(row.price_cents),0);
            if(!Number.isSafeInteger(total)) throw new ApiError(500,'Importe fuera de rango');
            const money=(value:number)=>(value/100).toLocaleString('es-CO',
              {style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:2});
            const selectedPackages=await client.query<{service_id:string}>(
              'SELECT service_id FROM v2_packages WHERE service_id=ANY($1::uuid[])',
              [selectedServices]);
            const amountLabel=services.rows.length===1&&selectedPackages.rowCount===1
              ?'Precio del paquete':selectedPackages.rowCount?'Total de la cotización':'Total individual';
            response=`Cotización ${quoteId}: ${services.rows.map(row=>row.name).join(', ')}. ${amountLabel}: ${money(total)}.`;
            const packages=await client.query<{id:string;name:string;price_cents:string;components:string[]}>(
              `SELECT p.service_id AS id,s.name,(s.price_cop*100)::bigint::text AS price_cents,
                array_agg(c.exam_id::text) AS components FROM v2_packages p
               JOIN services s ON s.id=p.service_id JOIN v2_package_components c
                 ON c.package_id=p.service_id WHERE s.active=true AND s.is_test=false
               GROUP BY p.service_id,s.name,s.price_cop`);
            const alternative=packages.rows.filter(row=>selectedServices.every(value=>
              row.components.includes(value)) && Number(row.price_cents)<total)
              .sort((a,b)=>Number(a.price_cents)-Number(b.price_cents))[0];
            if(alternative) response+=` El paquete ${alternative.name} cuesta ${money(Number(alternative.price_cents))}`+
              (alternative.components.some(value=>!selectedServices.includes(value))
                ? ' e incluye otros exámenes. Confírmalo antes de cambiar tu cotización.'
                : ' para los mismos exámenes.');
            await client.query(`UPDATE v2_quotes SET modality=$2,version=version+1,
              updated_at=now() WHERE id=$1`,[quoteId,selectedModality??'sede']);
          }
          if (requestedDate) {
            stage='booking_date';
            response+=' Para reservar, confirma si deseas sede o domicilio.';
          }
        }
      } else if (nextIntent==='faq') {
        if (/\b(sede|ubicacion|direccion|horario)\b/.test(input)||
            (topic?.kind==='location'&&followup(current.body))) {
          const places=await client.query<{name:string;address:string;hours:Record<string,string>}>(
            `SELECT name,address,hours FROM locations WHERE active=true ORDER BY name LIMIT 10`);
          if (places.rows.length) {
            topic={kind:'location',label:'la sede de SAINSA IPS'};
            response=places.rows.map(place=>{
              const days=['lunes','martes','miércoles','jueves','viernes','sábado','domingo'];
              const hours=days.filter(day=>place.hours?.[day])
                .map(day=>`${day}: ${place.hours[day]}`).join('; ');
              return `${place.name}: ${place.address.trim().replace(/[. ]+$/,'')}`+
                (hours?`. Horario registrado: ${hours}`:'');
            }).join('\n');
          }
        }
        if (!response) {
        const knowledge=await client.query<{id:string;title:string;body:string;version:number;rank:number}>(
          `SELECT id,title,body,version,
            ts_rank(to_tsvector('spanish',title||' '||body),plainto_tsquery('spanish',$1)) AS rank
           FROM knowledge_documents WHERE status='published'
             AND (valid_until IS NULL OR valid_until>=current_date)
             AND (category<>'preparation' OR clinical_approved=true)
             AND (id=$2 OR to_tsvector('spanish',title||' '||body) @@ plainto_tsquery('spanish',$1))
           ORDER BY (id=$2) DESC,rank DESC LIMIT 1`,[current.body,knowledgeSourceId]);
        const source=knowledge.rows[0];
        if (source && (source.id===knowledgeSourceId||Number(source.rank)>=.045)) {
          topic={kind:'faq',label:'tu consulta de información'};
          response=`${source.title}: ${source.body.slice(0,800)}`;
          await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
            VALUES(NULL,'v2.knowledge.used','knowledge_document',$1,$2)`,
            [source.id,JSON.stringify({messageId:id,version:source.version})]);
        } else {
          response='No tengo información aprobada para responder con certeza. Te comunico con Recepción.';
          await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,
            updated_at=now() WHERE id=$1`,[current.conversation_id]);
          await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
            consumer_version,priority) VALUES('staff.notification',$1,$2,2,20)
            ON CONFLICT(dedupe_key) DO NOTHING`,[`v2-no-knowledge:${id}`,
            JSON.stringify({conversationId:current.conversation_id,reason:'no_information'})]);
          nextIntent='human_handoff';
        }
        }
      } else {
        response='Con gusto te ayudamos. Cuéntame si necesitas información de exámenes, una cita o hablar con Recepción.';
      }
      if(['onsite_booking','home_booking','appointment_query','appointment_reschedule',
        'appointment_cancel'].includes(nextIntent)&&response)
        topic={kind:'appointment',label:'tu cita',...(appointmentId?{appointmentId}:{})};
      if(nextIntent==='results_query'&&response) topic={kind:'results',label:'tu consulta de resultados'};
      if(nextIntent==='emergency') topic=null;
      // A reply and the state transition are committed together. Retrying this message
      // cannot enqueue a second WhatsApp event.
      await client.query(`UPDATE conversation_state SET current_intent=$2,pending_intents=$3,
        conversation_stage=$4,appointment_id=$5,requested_date=$6,
        conversation_mode=$7,selected_services=$8,selected_modality=$9,selected_location=$10,
        pending_confirmation=$11,quote_id=$12,last_topic=$13,
        last_topic_updated_at=CASE WHEN last_topic IS DISTINCT FROM $13::jsonb
          THEN now() ELSE last_topic_updated_at END,
        state_version=state_version+1,last_interaction=now(),updated_at=now()
        WHERE conversation_id=$1`,[current.conversation_id,nextIntent,
        pausedBooking?[state.current_intent]:
          ['exam_search','faq'].includes(nextIntent)&&suspendedBooking
            ?[suspendedBooking]:intents.slice(1),stage,
        appointmentId,requestedDate,nextIntent==='human_handoff'?'human':'bot',selectedServices,
        selectedModality,selectedLocation,JSON.stringify(pendingConfirmation),quoteId,
        JSON.stringify(topic)]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
        VALUES('whatsapp.assistant.reply',$1,$2,2,10) ON CONFLICT(dedupe_key) DO NOTHING`,
        [`v2-reply:${id}`,JSON.stringify({messageId:id,conversationId:current.conversation_id,
          to:person.phone_e164,text:response,handoff:nextIntent==='human_handoff'})]);
      await client.query(`UPDATE messages SET processing_status='processed',processed_at=now(),
        processing_token=NULL,processing_locked_until=NULL,processing_error=NULL WHERE id=$1`,[id]);
      await client.query(`INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
        VALUES(NULL,'v2.message.process','message',$1,$2)`,[id,JSON.stringify({intents,stage})]);
      await client.query('COMMIT');
      return {status:'SUCCESS',queued:true,intents,stage,response};
    } catch(error) {await client.query('ROLLBACK');throw error;}
    finally {client.release();}
  });
};
