import {requestConsent} from '../consent.js';
import {checkAddress,streetInput} from './address-check.js';
import {live,validPoint,match} from './maps.js';
import type { FastifyPluginAsync } from 'fastify';
import { randomInt } from 'node:crypto';
import type {PoolClient} from 'pg';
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
  if (has(input,/\b(reprogram\w*|reagend\w*|posponer|postergar|cambiar|mover|aplazar|otra fecha|otro dia|otra hora)\b/) && has(input,/\b(cita|reserva|agend\w*|turno|mover|reprogram\w*|reagend\w*)\b/)) intents.push('appointment_reschedule');
  else if (has(input,/\b(cancelar|anular)\b/) && has(input,/\b(cita|reserva|agend|turno)\b/)) intents.push('appointment_cancel');
  else if (has(input,/\b(mi cita|mis citas|cita que tengo|cuando es mi cita)\b/)) intents.push('appointment_query');
  else if (has(input,/\b(agendar|reservar|quiero una cita|necesito una cita|cita para)\b/))
    intents.push(has(input,/\b(domicilio|casa)\b/)?'home_booking':'onsite_booking');
  if (has(input,/\b(resultado|pdf|informe)\b/)) intents.push('results_query');
  if (has(input,/\b(precio|costo|tarifa|cuanto cuesta|cuanto vale|cotiz\w*|examen(?:es)?|hemogramas?|glucosa|creatinina|paquetes?|electrocardiogramas?|laboratorio clinico)\b/)) intents.push('exam_search');
  if (has(input,/\b(horarios?|sede|ubicacion|direccion|medio de pago|convenio|preparacion)\b/)) intents.push('faq');
  if (!intents.length && has(input,/^(?:[¡!., ]*hola[!., ]*)?(?:buenos dias|buen dia|buenas|buenas tardes|saludos|hola)[!., ]*$/)) intents.push('greeting');
  if(intents.includes('exam_search')&&intents.some(x=>x==='onsite_booking'||x==='home_booking')&&
      /\b(precio|costo|tarifa|cuanto cuesta|cuanto vale)\b/.test(input))
    intents.sort((a,b)=>Number(b==='exam_search')-Number(a==='exam_search'));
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
  if (/\bpasado manana\b/.test(input)) return bogotaDate(new Date(Date.now()+2*86400000));
  if (/\bhoy\b/.test(input)) return bogotaDate(new Date());
  if (/\bmanana\b/.test(input.replace(/\b(?:de|por|en) la manana\b/g,''))) return bogotaDate(new Date(Date.now()+86400000));
  const iso=input.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return iso[0];
  const words=input.match(/\b(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?: de (20\d{2}))?\b/);
  if(words){
    const month=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'].indexOf(words[2]!)+1;
    const year=Number(words[3]??bogotaDate(new Date()).slice(0,4));
    const candidate=`${year}-${String(month).padStart(2,'0')}-${words[1]!.padStart(2,'0')}`;
    if(new Date(`${candidate}T12:00:00Z`).toISOString().slice(0,10)===candidate) return candidate;
  }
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

const money=(cents:number)=>(cents/100).toLocaleString('es-CO',
  {style:'currency',currency:'COP',maximumFractionDigits:0});
const localTime=(value:Date)=>new Intl.DateTimeFormat('es-CO',
  {timeZone:'America/Bogota',hour:'numeric',minute:'2-digit',hour12:true}).format(value);
const localDateTime=(value:Date)=>value.toLocaleString('es-CO',
  {timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'});
function timePeriod(input:string){
  if(/\b(?:en|por|de) la tarde\b|\b(?:en|por) las tardes\b/.test(input)) return 'tarde';
  if(/\b(?:en|por|de) la manana\b|\b(?:en|por) las mananas\b/.test(input)) return 'mañana';
  return null;
}
function desiredMinutes(value:string):number|null{
  const input=normalized(value);
  const found=input.match(/(?:a las? |las? )(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/)??
    input.match(/\b(\d{1,2})(?::(\d{2}))?\s*([ap]\.?\s*m\.?)$/) ??
    input.match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/);
  if(!found) return null;
  let hour=Number(found[1]),minute=Number(found[2]??0);
  if(hour>23||minute>59) return null;
  if(!found[3]&&timePeriod(input)==='tarde'&&hour>0&&hour<12)hour+=12;
  if(found[3]){if(hour>12||hour===0) return null;
    if(found[3].startsWith('p')&&hour<12) hour+=12;
    if(found[3].startsWith('a')&&hour===12) hour=0;
  }
  return hour*60+minute;
}
function slotMinutes(value:Date):number{
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Bogota',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(value);
  return Number(parts.find(x=>x.type==='hour')?.value)*60+
    Number(parts.find(x=>x.type==='minute')?.value);
}
const affirmative=(value:string)=>/^(si|si confirmo|confirmo|correcto|asi es)$/.test(
  normalized(value).replace(/[,.!]/g,'').trim());
type BookingItem={id:string;name:string;price_cents:string;duration_minutes:number;
  is_test:boolean;home_eligible:boolean|null};
export async function bookingFacts(client:PoolClient,ids:string[],kind:'sede'|'domicilio',zoneId:string|null,preview=false){
  const rows=await client.query<BookingItem>(`SELECT s.id,s.name,(s.price_cop*100)::bigint::text AS price_cents,
    s.duration_minutes,s.is_test,e.home_eligible FROM services s
    LEFT JOIN v2_exams e ON e.service_id=s.id
    WHERE s.id=ANY($1::uuid[]) AND s.active=true ORDER BY s.name`,[ids]);
  if(!ids.length||rows.rows.length!==ids.length||rows.rows.some(row=>row.is_test))
    throw new ApiError(409,'Uno de los servicios ya no está disponible para cotizar');
  const needsReview=kind==='domicilio'&&rows.rows.some(row=>row.home_eligible!==true);
  if(needsReview&&!preview)
    throw new ApiError(409,'Un examen requiere confirmar la toma a domicilio con Recepción');
  const duration=rows.rows.reduce((sum,row)=>sum+Number(row.duration_minutes),0);
  if(!Number.isSafeInteger(duration)||duration>480) throw new ApiError(409,
    'La duración de los exámenes requiere coordinación de Recepción');
  const fee=zoneId?await client.query<{fee_cents:string}>(
    'SELECT fee_cents::text FROM v2_coverage_zones WHERE id=$1 AND active=true',[zoneId]):null;
  if(kind==='domicilio'&&!fee?.rowCount) throw new ApiError(409,'La cobertura ya no está disponible');
  const servicesTotal=rows.rows.reduce((sum,row)=>sum+Number(row.price_cents),0);
  const travelFee=kind==='domicilio'?Number(fee!.rows[0]!.fee_cents):0;
  if(!Number.isSafeInteger(servicesTotal+travelFee)) throw new ApiError(500,'Importe fuera de rango');
  return {needsReview,items:rows.rows,duration,servicesTotal,travelFee,total:servicesTotal+travelFee};
}

export function quoteSummary(facts:Awaited<ReturnType<typeof bookingFacts>>,key:string){
  return {text:['¡Tenemos cobertura! Estos son los valores de tu cita a domicilio:',
    ...facts.items.map(item=>'• '+item.name+' · '+money(Number(item.price_cents))),
    'Subtotal: '+money(facts.servicesTotal),'Desplazamiento: '+money(facts.travelFee),
    (facts.needsReview?'Total estimado: ':'Total: ')+money(facts.total),facts.needsReview?
      'La dirección tiene cobertura. Antes de reservar, falta confirmar si podemos realizar todos los exámenes a domicilio.':'¿Te gustaría elegir la fecha?'].join('\n'),
    buttons:facts.needsReview?[{id:'visit:site:'+key,title:'Agendar en sede'},{id:'visit:staff:'+key,title:'Consultar toma'}]:[{id:'visit:book:'+key,title:'Agendar cita'},{id:'visit:edit:'+key,title:'Modificar exámenes'},
      {id:'visit:staff:'+key,title:'Hablar con asesor'}]};
}

async function nextDays(ids:string[],duration:number,key:string){
  const today=bogotaDate(new Date());
  const buttons:Array<{id:string;title:string}>=[];
  for(let i=0;i<31&&buttons.length<2;i++){
    const day=new Date(today+'T12:00:00Z');
    day.setUTCDate(day.getUTCDate()+i);
    const date=bogotaDate(day);
    const slots=await findAvailability({date,kind:'domicilio',serviceId:ids.length===1?ids[0]:undefined,durationMinutes:duration});
    if(slots.items.length)buttons.push({id:'visit:'+date+':'+key,title:i===0?'Hoy':i===1?'Mañana':
      day.toLocaleDateString('es-CO',{timeZone:'America/Bogota',weekday:'short',day:'numeric',month:'short'}).slice(0,20)});
  }
  buttons.push({id:'visit:other:'+key,title:'Otra fecha'});
  return buttons;
}

type State = {current_intent:string|null;conversation_stage:string;appointment_id:string|null;
  requested_date:string|Date|null;pending_intents:string[];state_version:string;
  selected_services:string[];selected_modality:'sede'|'domicilio'|null;selected_location:string|null;
  selected_coverage_zone_id:string|null;selected_address:string|null;
  selected_patient_name:string|null;pending_confirmation:Record<string,unknown>|null;
  quote_id:string|null;last_topic:Topic|null};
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
      const conversation=await client.query<{contact_id:string;mode:string;phone_e164:string;
        full_name:string;booking_name_confirmed_at:Date|null}>(
        `SELECT v.contact_id,v.mode,COALESCE(c.phone_e164,c.whatsapp_user_id) AS phone_e164,
          c.full_name,c.booking_name_confirmed_at
         FROM conversations v JOIN contacts c ON c.id=v.contact_id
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
        selected_location,selected_coverage_zone_id,selected_address,selected_patient_name,
        pending_confirmation,quote_id,last_topic
        FROM conversation_state WHERE conversation_id=$1 FOR UPDATE`,
        [current.conversation_id])).rows[0]!;
      const input=normalized(current.body);
      let topic=state.last_topic;
      const resetTopic=/\b(olvida lo anterior|empecemos de nuevo|empezar de nuevo|nuevo tema)\b/.test(input);
      if(resetTopic) topic=null;
      const direct=classifyV2(current.body);
      // A new, explicit booking supersedes an unfinished selection, never a confirmed appointment.
      const explicitBooking=['onsite_booking','home_booking'].includes(direct[0]!)&&
        !current.metadata.interactiveId&&!resetTopic&&!/\b(antes de|resultados?|entrega|preparacion)\b/.test(input)&&
        /\b((?:agendar|reservar) (?:una |la )?(?:cita|prueba|examen)|quiero una cita|necesito una cita|una cita para)\b/.test(input);
      if(explicitBooking&&['select_time','booking_date','collect_name','collect_address',
          'confirm_booking','reschedule_offer','reschedule_date'].includes(state.conversation_stage)){
        await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE conversation_id=$1
          AND consumer_version=2 AND redeemed_at IS NULL AND expires_at>now()`,[current.conversation_id]);
        Object.assign(state,{conversation_stage:'idle',current_intent:null,requested_date:null,
          pending_intents:[],pending_confirmation:null,appointment_id:null,selected_services:[],
          selected_modality:null,selected_location:null,selected_address:null,
          selected_coverage_zone_id:null,selected_patient_name:null,quote_id:null});
        topic=null;
      }
      let intents=hint??direct;
      if(resetTopic) intents=['greeting'];
      if (['greeting','emergency','human_handoff','appointment_reschedule','appointment_cancel',
        'onsite_booking','home_booking','exam_search'].includes(direct[0]!)&&!resetTopic)
        intents=direct;
      if(['onsite_booking','home_booking'].includes(state.current_intent??'')&&
          /\b(resultados?|entrega)\b/.test(input)&&/\b(cuanto|demor\w*|tard\w*|tiempo)\b/.test(input))
        intents=['results_query'];
      const moving=state.current_intent==='appointment_reschedule'&&
        ['reschedule_date','reschedule_offer'].includes(state.conversation_stage);
      const pendingCode=state.pending_confirmation?.moveCode;
      const confirmMove=moving&&typeof pendingCode==='string'&&
        (current.metadata.interactiveId==='move:'+pendingCode||
          (!current.metadata.interactiveId&&affirmative(current.body)));
      const code=confirmMove?pendingCode:input.match(/^([0-9]{6})(?:\s+(.+))?$/)?.[1];
      if (code) intents=['appointment_query'];
      const explicitResultReply=/^(quiero mis resultados|recibir resultados|enviamelos|envialos)$/.test(input);
      const acceptedHandoff=state.conversation_stage==='offer_handoff'&&
        (affirmative(current.body)||/^(si,? por favor|claro|por favor|dale)[.!]?$/.test(input));
      const resultReply=explicitResultReply||(!confirmMove&&!acceptedHandoff&&(/^(si|enviar)$/.test(input)&&
        !['confirm_booking','collect_name','collect_address','select_time',
          'cancel_confirmation','reschedule_date','reschedule_offer','geo_confirm','geo_retry'].includes(state.conversation_stage)));
      const readyNotice=resultReply&&process.env.SAINSA_V2_RESULTS_ENABLED==='true'&&
        process.env.SAINSA_RESULT_TEMPLATE?await client.query(`SELECT 1 FROM result_notices
          WHERE contact_id=$1 AND consumer_version=2 AND state='notified'
          AND notified_at>now()-interval '7 days' LIMIT 1`,[person.contact_id]):null;
      // Resolve scheduling answers before consulting the catalog or accepting AI guesses.
      if(moving&&!code&&!resetTopic&&direct[0]==='unknown'&&
          (dateFromMessage(current.body)||desiredMinutes(current.body)!==null)&&
          compact(input).split(' ').every(word=>
            /^(?:\d+|a|m|p|am|pm|de|del|el|la|las|los|en|al|para|por|favor|me|queria|quiero|quisiera|puede|ser|podria|mejor|prefiero|hora|horas|dia|hoy|pasado|manana|tarde|noche|prox|proximo|este|lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)$/.test(word))){
        intents=['appointment_reschedule'];
      }
      if(intents[0]==='unknown'&&!resetTopic&&
          searchCatalogReferences(current.body,await catalogReferences(client),1).length)
        intents=['exam_search'];

      const suspendedBooking=state.pending_intents.find(intent=>
        intent==='onsite_booking'||intent==='home_booking') as Intent|undefined;
      if(intents[0]==='unknown'&&suspendedBooking)
        intents=[suspendedBooking];
      if (intents[0]==='unknown' && state.current_intent==='exam_search' &&
          dateFromMessage(current.body)) intents=['exam_search'];
      if (intents[0]==='unknown' && state.current_intent==='exam_search' &&
          /\b(agrega|agregale|anade|quitale|quita|elimina)\b/.test(input))
        intents=['exam_search'];
      if(intents[0]==='unknown'&&state.current_intent==='exam_search'&&
          state.selected_modality==='domicilio'&&state.selected_services.length>0&&
          /,|\b(barrio|sector)\b/.test(input)) intents=['home_booking'];
      if(state.conversation_stage==='offer_booking'&&state.selected_services.length>0){
        if(/\b(domicilio|casa)\b/.test(input)) intents=['home_booking'];
        else if(/\b(sede|presencial)\b/.test(input)) intents=['onsite_booking'];
        else if(affirmative(current.body)&&state.selected_modality)
          intents=[state.selected_modality==='domicilio'?'home_booking':'onsite_booking'];
      }
      if (intents[0]==='unknown'&&topic&&followup(current.body))
        intents=[topic.kind==='catalog'?'exam_search':topic.kind==='location'||topic.kind==='faq'
          ?'faq':topic.kind==='results'?'results_query':'appointment_query'];
      if (intents[0]==='unknown' && ['onsite_booking','home_booking'].includes(state.current_intent??''))
        intents=[state.current_intent as Intent];
      if(['select_time','collect_name','collect_address','confirm_booking'].includes(state.conversation_stage)&&
          ['unknown','greeting'].includes(intents[0]!)&&
          ['onsite_booking','home_booking'].includes(state.current_intent??''))
        intents=[state.current_intent as Intent];
      if (['onsite_booking','home_booking'].includes(state.current_intent??'') &&
          ['exam_search','faq'].includes(intents[0]!) && !/\b(precio|cuanto cuesta|horarios?|preparacion)\b/.test(input))
        intents=[state.current_intent as Intent];
      const geo=/domicilio|en mi casa|a mi casa/.test(input)||state.selected_modality==='domicilio'||intents.includes('home_booking')?await live(client):null;
      const pin=current.metadata.point as number[]|undefined;
      const addressInput=!!pin||!!streetInput(current.body)||(/\d/.test(current.body)&&/[,#]|\b(calle|carrera|cra|cl|avenida|diagonal|transversal)\b/i.test(current.body));
      if(geo&&state.selected_modality==='domicilio'&&addressInput&&!intents.some(i=>['emergency','human_handoff','appointment_cancel'].includes(i))) intents=['home_booking'];
      const geoAction=String(current.metadata.interactiveId??'');
      const awaitingGeo=!!geo&&state.selected_modality==='domicilio'&&
        (['geo_confirm','geo_retry','coverage_zone'].includes(state.conversation_stage)||
          (state.conversation_stage==='offer_booking'&&!state.selected_coverage_zone_id));
      const visit=geoAction.startsWith('visit:')?geoAction.split(':')[1]:'';
      const staleVisit=!!visit&&(!state.pending_confirmation?.visitKey||geoAction.split(':')[2]!==state.pending_confirmation?.visitKey||
        (state.conversation_stage==='home_quote'&&!['book','edit','staff'].includes(visit))||
        (state.conversation_stage==='outside_zone'&&!['site','staff'].includes(visit))||
        (state.conversation_stage==='visit_day'&&!(state.pending_confirmation?.days as string[]|undefined)?.includes(visit))||
        (state.conversation_stage==='visit_review'&&!['site','staff'].includes(visit))||
        !['home_quote','outside_zone','visit_review','visit_day'].includes(state.conversation_stage));
      const staleGeoAction=geoAction.startsWith('geo:')&&(
        state.conversation_stage!=='geo_confirm'||!state.pending_confirmation?.addressId||
        geoAction.split(':')[2]!==state.pending_confirmation.addressId);
      if(staleGeoAction||staleVisit){
        await client.query("UPDATE messages SET processing_status='processed',processed_at=now(),processing_token=NULL,processing_locked_until=NULL WHERE id=$1",[id]);
        await client.query('COMMIT');
        return {status:'STALE_ADDRESS',queued:false};
      }
      const geoReply=awaitingGeo&&!explicitBooking&&!['emergency','human_handoff','appointment_cancel','appointment_reschedule'].includes(direct[0]!)&&
        (geoAction.startsWith('geo:')||addressInput||affirmative(current.body)||
          /\b(barrio|calle|carrera|avenida|bucaramanga|floridablanca|giron|piedecuesta)\b/.test(input)||
          /^(no|corregir direccion|enviar ubicacion)$/.test(compact(input))||
          /\b(no puedo|no se como|no tengo gps|no tengo ubicacion)\b/.test(input));
      if(geoReply)intents=[/\b(no puedo|no se como|no tengo gps|no tengo ubicacion)\b/.test(input)
        ?'human_handoff':'home_booking'];
      // Slot navigation is a reply to the active booking, even if the model guessed a query.
      const moreSlots=/^(?:(?:quiero|puedo|me puedes mostrar|hay) )?(?:ver )?(?:mas|otros|otras) (?:horarios|opciones|cupos|horas)(?: por favor)?$/.test(compact(input));
      const period=timePeriod(input);
      const choosing=state.conversation_stage==='select_time';
      const slotReply=(choosing||state.conversation_stage==='booking_date')&&
        (state.current_intent==='onsite_booking'||state.current_intent==='home_booking')&&
        (moreSlots||String(current.metadata.interactiveId??'').startsWith('offer:')||
          (direct[0]==='unknown'&&(period||desiredMinutes(input)!==null||dateFromMessage(input))));
      if(slotReply&&!code)intents=[state.current_intent as Intent];
      const homeHoursQuery=/\bdomicilios?\b/.test(input)&&/\bhorarios?\b/.test(input)&&
        !/\b(mas|otros|agendar|reservar|cita|reprogramar|hoy|manana|cancelar|asesor|recepcion)\b/.test(input);
      if(homeHoursQuery)intents=['faq'];
      if(acceptedHandoff)intents=['human_handoff'];
      if(visit)intents=[visit==='staff'?'human_handoff':visit==='site'?'onsite_booking':'home_booking'];
      let response='';
      let newBooking:string|undefined;
      let replyButtons:Array<{id:string;title:string}>=[];
      let nextIntent:Intent=intents[0]!;
      const pausedBooking=(state.current_intent==='onsite_booking'||
        state.current_intent==='home_booking')&&
        ['exam_search','faq','results_query'].includes(nextIntent)&&
        /\b(precio|cuanto cuesta|horarios?|preparacion|resultados?|demor\w*|entrega)\b/.test(input);
      let stage='idle';
      let appointmentId=state.appointment_id;
      let requestedDate: string|null=null;
      let selectedServices=state.selected_services??[];
      if(nextIntent==='exam_search'&&topic?.kind!=='catalog'&&
          !['onsite_booking','home_booking'].includes(state.current_intent??'')&&
          !suspendedBooking) selectedServices=[];
      let selectedModality=state.selected_modality;
      let selectedLocation=state.selected_location;
      let selectedCoverageZoneId=state.selected_coverage_zone_id;
      let selectedAddress=state.selected_address;
      let selectedPatientName=state.selected_patient_name??
        (person.booking_name_confirmed_at?person.full_name:null);
      let pendingConfirmation=state.pending_confirmation;
      let quoteId=state.quote_id;
      if(resetTopic){selectedServices=[];selectedModality=null;selectedLocation=null;
        selectedCoverageZoneId=null;selectedAddress=null;
        pendingConfirmation=null;quoteId=null;}
      let catalogCandidates:Array<{id:string;name:string}>=[];
      let referenceMatches:ReturnType<typeof searchCatalogReferences>=[];
      if (/\bdomicilio|en mi casa|a mi casa\b/.test(input)) selectedModality='domicilio';
      else if (/\bsede|presencial\b/.test(input)) selectedModality='sede';
      if(selectedModality!==state.selected_modality){selectedCoverageZoneId=null;
        selectedAddress=null;pendingConfirmation=null;}
      if (!visit&&!slotReply&&!geoReply&&!(geo&&addressInput&&state.selected_modality==='domicilio'&&!explicitBooking)&&intents.some(intent=>['exam_search','onsite_booking','home_booking'].includes(intent))) {
        const matchedService=await client.query<{id:string;name:string}>(
          `SELECT DISTINCT s.id,s.name FROM services s
           LEFT JOIN v2_exam_synonyms y ON y.exam_id=s.id
           WHERE s.active=true AND (position(lower(s.name) in $1)>0 OR
             (y.synonym IS NOT NULL AND position(lower(y.synonym) in $1)>0)
             OR (s.id=$2 AND EXISTS(SELECT 1 FROM v2_exams e WHERE e.service_id=s.id)))
           ORDER BY s.name LIMIT 20`,[input,catalogServiceId]);
        catalogCandidates=matchedService.rows;
        if(!matchedService.rowCount&&(nextIntent==='exam_search'||explicitBooking))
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
          await client.query(`INSERT INTO v2_exam_consultations(message_id,service_id)
            SELECT $1,e.service_id FROM v2_exams e JOIN services s ON s.id=e.service_id
            WHERE e.service_id=ANY($2::uuid[]) AND
              (position(lower(s.name) in $3)>0 OR EXISTS(
                SELECT 1 FROM v2_exam_synonyms y WHERE y.exam_id=e.service_id
                  AND position(lower(y.synonym) in $3)>0))
            ON CONFLICT DO NOTHING`,[id,ids,input]);
          selectedServices=/\b(quita|quitale|elimina|sin)\b/.test(input)
            ? selectedServices.filter(item=>!ids.includes(item))
            : /\b(tambien|ademas|agrega|agregale|anade|anadele|y el|y la)\b/.test(input)
              ? [...new Set([...selectedServices,...ids])]:ids;
        }
      }
      if(explicitBooking&&!selectedServices.length&&(referenceMatches.length||catalogNotFound||
          (catalogAmbiguous&&catalogCandidates.length>1))) nextIntent='exam_search';
      if(selectedServices.length>1){
        const included=await client.query<{exam_id:string}>(
          `SELECT DISTINCT exam_id::text FROM v2_package_components
           WHERE package_id=ANY($1::uuid[]) AND exam_id=ANY($1::uuid[])`,[selectedServices]);
        const covered=new Set(included.rows.map(row=>row.exam_id));
        selectedServices=selectedServices.filter(value=>!covered.has(value));
      }
      if (nextIntent==='emergency') {
        response='Si se trata de una urgencia médica, comunícate de inmediato con la línea de emergencias o acude al servicio de urgencias más cercano.';
      } else if (resultReply && readyNotice?.rowCount) {
        const notice=await client.query<{id:string}>(`SELECT n.id FROM result_notices n
          JOIN contacts c ON c.id=n.contact_id WHERE c.id=$1 AND n.consumer_version=2
          AND n.state='notified' AND n.notified_at>now()-interval '7 days'
          AND c.identity_verified_at IS NOT NULL AND c.email IS NOT NULL
          AND communication_allowed(c)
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
      } else if(state.conversation_stage==='offer_booking'&&affirmative(current.body)&&
          !selectedModality&&selectedServices.length){
        stage='offer_booking';
        response='¡Con gusto! ¿Prefieres venir a nuestra sede o que vayamos a tu domicilio?';
      } else if (nextIntent==='human_handoff') {
        await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,updated_at=now() WHERE id=$1`,
          [current.conversation_id]);
        await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
          VALUES('staff.notification',$1,$2,2,20) ON CONFLICT(dedupe_key) DO NOTHING`,
          [`v2-handoff-message:${id}`,JSON.stringify({conversationId:current.conversation_id,
            reason:/\b(interpreta|interpretar|diagnostico|medicamento)\b/.test(input)
              ?'clinical_special':'requested'})]);
        if(awaitingGeo)pendingConfirmation=null;
        response='Te comunicamos con nuestro equipo de Recepción. Te responderán por este mismo chat.';
      } else if (moving&&!code&&/^(no|no gracias|mejor no|dejala asi)$/.test(compact(current.body))) {
        await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE conversation_id=$1
          AND appointment_id=$2 AND consumer_version=2 AND redeemed_at IS NULL AND expires_at>now()`,
          [current.conversation_id,state.appointment_id]);
        pendingConfirmation=null;
        response='De acuerdo, no hice ningún cambio en tu cita.';
      } else if (code) {
        pendingConfirmation=null;
        const offered=await client.query<{id:string;contact_id:string;appointment_id:string|null;
          appointment_version_text:string|null;service_id:string|null;rule_id:string;starts_at:Date;
          address:string|null;fulfilled_appointment_id:string|null;kind:string}>(
          `SELECT o.*,o.appointment_version::text AS appointment_version_text,r.kind
           FROM appointment_offers o JOIN availability_rules r ON r.id=o.rule_id
           WHERE o.code=$1 AND o.conversation_id=$2 AND o.contact_id=$3
             AND o.consumer_version=2 AND o.expires_at>now() FOR UPDATE OF o`,
          [code,current.conversation_id,person.contact_id]);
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
          if(!offer.appointment_id)newBooking=bookedId;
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
          v2_home_visit_id:string|null;duration_minutes:number;item_count:number}>(
          `SELECT a.id,a.kind,a.starts_at,a.service_id,a.location_id,a.v2_home_visit_id,
            a.updated_at::text AS appointment_version,s.name,
            EXTRACT(EPOCH FROM (a.ends_at-a.starts_at))/60 AS duration_minutes,
            (SELECT count(*)::int FROM v2_appointment_items i WHERE i.appointment_id=a.id) AS item_count
           FROM appointments a LEFT JOIN services s ON s.id=a.service_id
           WHERE a.contact_id=$1 AND a.status='confirmed' AND a.starts_at>now()
             AND ($2::uuid IS NULL OR a.id=$2)
           ORDER BY a.starts_at LIMIT 10`,[person.contact_id,moving?state.appointment_id:null]);
        if (!bookings.rowCount) {
          appointmentId=null;
          if(moving)response='La cita que querías cambiar ya no está disponible para reprogramar. ¿Quieres que te comunique con Recepción?';
          else response='No encuentro citas futuras asociadas a este celular. Si necesitas ayuda, te comunicamos con Recepción.';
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
            const preferred=desiredMinutes(current.body);
            pendingConfirmation=null;
            requestedDate=dateFromMessage(current.body)??(moving&&preferred!==null?
              (state.requested_date instanceof Date?state.requested_date.toISOString().slice(0,10):state.requested_date):null);
            stage=requestedDate?'reschedule_offer':'reschedule_date';
            if (requestedDate) {
              const available=await findAvailability({kind:target.kind,date:requestedDate,
                serviceId:target.item_count>1?undefined:target.service_id??undefined,
                locationId:target.location_id??undefined,
                durationMinutes:Number(target.duration_minutes)});
              const allSlots=available.items as Array<{rule_id:string;starts_at:Date}>;
              const exact=preferred===null?undefined:allSlots.find(slot=>slotMinutes(slot.starts_at)===preferred);
              const slots=exact?[exact]:allSlots.slice(0,5);
              await client.query(`UPDATE appointment_offers SET expires_at=now()
                WHERE conversation_id=$1 AND appointment_id=$2 AND consumer_version=2
                AND redeemed_at IS NULL AND expires_at>now()`,[current.conversation_id,target.id]);
              const lines:string[]=[];
              for (const slot of slots) {
                const offerCode=String(randomInt(100000,1000000));
                await client.query(`INSERT INTO appointment_offers(code,contact_id,conversation_id,
                  appointment_id,appointment_version,service_id,rule_id,starts_at,consumer_version)
                  VALUES($1,$2,$3,$4,(SELECT updated_at FROM appointments WHERE id=$4),
                    (SELECT service_id FROM appointments WHERE id=$4),$5,$6,2)`,
                  [offerCode,person.contact_id,current.conversation_id,target.id,
                  slot.rule_id,slot.starts_at]);
                if(exact){
                  pendingConfirmation={moveCode:offerCode};
                  replyButtons=[{id:'move:'+offerCode,title:'Confirmar cambio'}];
                }
                lines.push(`${new Date(slot.starts_at).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'short',timeStyle:'short'})}: ${offerCode}`);
              }
              if(exact){
                response=`¡Sí, hay disponibilidad! ¿Confirmas que cambiemos tu cita del ${when} al ${localDateTime(exact.starts_at)}? Tu cita original sigue vigente hasta que confirmes.`;
              }else response=(preferred!==null&&lines.length?'Esa hora no está disponible. ':'')+(lines.length?`Tu cita actual es el ${when}. Cupos para ${requestedDate}:\n${lines.join('\n')}\nResponde con un código para confirmar el cambio. Tu cita original sigue vigente hasta entonces.`:
                `No hay cupos disponibles para ${requestedDate}. Tu cita original sigue vigente. Indícame otra fecha.`);
            } else response=`Encontré tu cita del ${when}. ¿Para qué nueva fecha quieres cambiarla?`;
          }
        }
      } else if (nextIntent==='results_query') {
        if(/\b(cuanto|demor\w*|tard\w*|entrega|tiempo)\b/.test(input)&&selectedServices.length){
          const times=await client.query<{name:string;delivery_hours:number|null}>(
            `SELECT s.name,e.delivery_hours FROM services s LEFT JOIN v2_exams e
             ON e.service_id=s.id WHERE s.id=ANY($1::uuid[]) AND s.active=true
             ORDER BY s.name`,[selectedServices]);
          response=times.rows.length===selectedServices.length&&
            times.rows.every(row=>row.delivery_hours!==null)
            ?`Los tiempos registrados son: ${times.rows.map(row=>
              `${row.name}, ${row.delivery_hours} horas`).join('; ')}. ¿Seguimos con tu cita?`
            :'Aún no tengo un tiempo de entrega confirmado para todos esos exámenes. Recepción puede verificarlo. ¿Seguimos con tu cita?';
        }else response='Podemos consultar la disponibilidad de tus resultados. Si recibiste un aviso de resultados listos, responde a ese aviso para solicitar los PDF protegidos.';
      } else if (nextIntent==='onsite_booking'||nextIntent==='home_booking') {
        try {
        const kind=nextIntent==='home_booking'?'domicilio':'sede';
        selectedModality=kind;
        if(visit==='site'){selectedCoverageZoneId=null;selectedAddress=null;quoteId=null;pendingConfirmation=null;}
        if(visit==='edit'){stage='visit_edit';pendingConfirmation=null;response='¿Qué exámenes deseas agregar, quitar o cambiar?';}
        if(visit==='other'){stage='booking_date';pendingConfirmation=null;response='¿Para qué fecha te gustaría la cita?';}
        requestedDate=(geo&&addressInput?null:dateFromMessage(current.body))??(state.requested_date instanceof Date
          ?state.requested_date.toISOString().slice(0,10):state.requested_date);
        const savedDate=state.requested_date instanceof Date
          ?state.requested_date.toISOString().slice(0,10):state.requested_date;
        const newDate=Boolean(dateFromMessage(current.body)&&dateFromMessage(current.body)!==savedDate);
        if(newDate&&!(geo&&addressInput)){pendingConfirmation=null;if(!geo)selectedAddress=null;}
        if(visit&&/^\d{4}-/.test(visit)){requestedDate=visit;pendingConfirmation=null;}
        if(kind==='domicilio'&&geo){
          if(selectedCoverageZoneId&&!geo.zones.some(z=>z.zoneId===selectedCoverageZoneId)){
            selectedCoverageZoneId=null;selectedAddress=null;pendingConfirmation=null;
          }
          if(addressInput||(!selectedCoverageZoneId&&awaitingGeo&&!visit)){
            const previous=selectedAddress;
            const awaiting=state.conversation_stage==='geo_confirm'&&!!previous;
            const confirm=awaiting&&!addressInput&&(geoAction==='geo:yes:'+state.pending_confirmation?.addressId||
              (!geoAction&&affirmative(current.body)));
            const original=confirm?previous!:current.body.trim();
            const street=streetInput(original);
            const retry=state.conversation_stage==='geo_retry'||state.pending_confirmation?.retried===true;
            pendingConfirmation=null;selectedCoverageZoneId=null;quoteId=null;requestedDate=null;
            await client.query("UPDATE appointment_offers SET expires_at=now() WHERE conversation_id=$1 AND consumer_version=2 AND redeemed_at IS NULL AND expires_at>now()",[current.conversation_id]);
            if(pin){
              const coords=validPoint(pin);
              const hit=coords&&match(geo,coords);
              if(hit){selectedCoverageZoneId=hit.zoneId!;selectedAddress='Ubicación: '+coords![1]+', '+coords![0];}
              else{stage='outside_zone';response='No encontramos cobertura para ese punto. ¿Prefieres agendar en sede o hablar con Recepción?';
                pendingConfirmation={visitKey:id};replyButtons=[{id:'visit:site:'+id,title:'Agendar en sede'},{id:'visit:staff:'+id,title:'Hablar con asesor'}];}
            }else{
              if(!confirm&&(!awaiting||addressInput))selectedAddress=original.slice(0,300);
              const check=confirm?{kind:'review' as const}:street?await checkAddress(street):{kind:'incomplete' as const};
              if(check.kind==='exact'){
                const hit=match(geo,check.point);
                if(hit?.zoneId){
                  selectedCoverageZoneId=hit.zoneId;
                }else if(!hit&&geo.zones.length){
                  stage='outside_zone';response='Por ahora no cubrimos esa dirección. ¿Prefieres agendar en sede o hablar con Recepción?';
                  pendingConfirmation={visitKey:id};
                  replyButtons=[{id:'visit:site:'+id,title:'Agendar en sede'},{id:'visit:staff:'+id,title:'Hablar con asesor'}];
                }else throw new ApiError(409,'No pude verificar la zona publicada');
              }else if(check.kind==='confirm'){
                stage='geo_confirm';pendingConfirmation={addressId:id,retried:retry};
                response='Google Maps encontró esta dirección aproximada:\n'+check.label+'\n¿Es correcta para tu domicilio?';
                replyButtons=[{id:'geo:yes:'+id,title:'Sí, es correcta'},{id:'geo:edit:'+id,title:'Corregir dirección'}];
              }else if(check.kind==='incomplete'&&!retry){
                stage='geo_retry';response='¿Podrías verificar la dirección y escribirla nuevamente con el número, barrio y municipio?';
              }else{
                stage='coverage_review';nextIntent='human_handoff';
                response='Gracias. Te comunico con Recepción para verificar la cobertura y la tarifa de tu domicilio. Conservamos los exámenes que elegiste.';
                await client.query("UPDATE conversations SET mode='human',assigned_to=NULL,status='open',updated_at=now() WHERE id=$1",[current.conversation_id]);
                await client.query("INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority) VALUES('staff.notification',$1,$2,2,20) ON CONFLICT DO NOTHING",
                  ['coverage:'+id,JSON.stringify({conversationId:current.conversation_id,reason:'coverage_review'})]);
              }
            }
          }
          if(!response&&selectedCoverageZoneId&&!addressInput&&(visit==='book'||state.conversation_stage==='visit_edit'||(state.conversation_stage==='home_quote'&&affirmative(current.body)))){
            const facts=await bookingFacts(client,selectedServices,kind,selectedCoverageZoneId,true);
            if(facts.needsReview||facts.total!==state.pending_confirmation?.total){
              const quote=quoteSummary(facts,id);response=quote.text;replyButtons=quote.buttons;
              stage=facts.needsReview?'visit_review':'home_quote';pendingConfirmation={visitKey:id,total:facts.total};
            }else{
              replyButtons=await nextDays(selectedServices,facts.duration,id);
              stage='visit_day';pendingConfirmation={visitKey:id,days:replyButtons.map(b=>b.id.split(':')[1])};
              response=replyButtons.length>1?'¿Qué día prefieres para tu domicilio?':'No encontré cupos en los próximos 31 días. ¿Quieres elegir otra fecha?';
            }
          }
        }else if(kind==='domicilio'&&!selectedCoverageZoneId){
          const parts=current.body.split(',').map(part=>part.trim());
          const zones=await client.query<{id:string;municipality:string;neighborhood:string}>(
            'SELECT id,municipality,neighborhood FROM v2_coverage_zones WHERE active=true LIMIT 500');
          const matching=zones.rows.filter(zone=>input.includes(normalized(zone.municipality))&&
            input.includes(normalized(zone.neighborhood).replace(/^(barrio|sector)\s+/,'')));
          if(matching.length===1){selectedCoverageZoneId=matching[0]!.id;
              if(parts.length>=3&&parts.slice(2).join(', ').length>=8)
                selectedAddress=parts.slice(2).join(', ');}
          else if(parts.length>=2) response='Gracias. No encuentro cobertura confirmada para ese sector. ¿Prefieres atención en sede o que te comunique con Recepción?';
          }
        if(!response&&!(geo&&addressInput)&&state.conversation_stage==='collect_name'&&!selectedPatientName){
          const name=current.body.trim();
          if(/^[\p{L}][\p{L}\s.'-]{3,119}$/u.test(name)&&name.split(/\s+/).length>=2){
            selectedPatientName=name;stage='collect_address';
            await client.query(`UPDATE contacts SET full_name=$2,
              booking_name_confirmed_at=now(),updated_at=now() WHERE id=$1`,
              [person.contact_id,name]);
          } else response='Para registrar correctamente la cita, ¿me compartes el nombre y apellido del paciente?';
        }
        if(!response&&state.conversation_stage==='collect_address'&&kind==='domicilio'&&
            !selectedAddress&&selectedPatientName){
          const address=current.body.trim();
          if(address.length>=8&&address.length<=300) selectedAddress=address;
          else response='¿Me indicas la dirección completa de la toma, con número y apartamento si aplica?';
        }
        if(!response&&state.conversation_stage==='confirm_booking'&&pendingConfirmation){
          if(affirmative(current.body)){
            const offerId=uuid(pendingConfirmation.offerId);
            const offer=await client.query<{id:string;rule_id:string;starts_at:Date;
              fulfilled_appointment_id:string|null}>(`SELECT id,rule_id,starts_at,fulfilled_appointment_id
              FROM appointment_offers WHERE id=$1 AND conversation_id=$2 AND contact_id=$3
              AND expires_at>now() FOR UPDATE`,[offerId,current.conversation_id,person.contact_id]);
            if(!offer.rowCount||offer.rows[0]!.fulfilled_appointment_id){
              response='Ese horario ya venció. Busquemos otro disponible.';stage='booking_date';
              pendingConfirmation=null;
            }else{
              const facts=await bookingFacts(client,selectedServices,kind,selectedCoverageZoneId);
              if(facts.total!==pendingConfirmation.totalCents||
                  facts.duration!==pendingConfirmation.durationMinutes){
                response=`El valor o la duración cambió antes de confirmar. El total vigente es ${money(facts.total)}. Te mostraré horarios actualizados.`;
                stage='booking_date';pendingConfirmation=null;
              }else{
                const booked=await bookAppointment({contactId:person.contact_id,
                  serviceId:selectedServices[0],ruleId:offer.rows[0]!.rule_id,
                  startsAt:offer.rows[0]!.starts_at.toISOString(),address:selectedAddress,
                  durationMinutes:facts.duration},null,client,2);
                for(const item of facts.items) await client.query(`INSERT INTO v2_appointment_items
                  (appointment_id,service_id,unit_price_cents) VALUES($1,$2,$3)`,
                  [booked.id,item.id,item.price_cents]);
                await client.query(`UPDATE appointments SET v2_coverage_zone_id=$2,
                  v2_quote_id=$3,travel_cents=$4 WHERE id=$1`,[booked.id,selectedCoverageZoneId,quoteId,facts.travelFee]);
                await client.query(`UPDATE contacts SET full_name=$2,
                  booking_name_confirmed_at=now(),updated_at=now() WHERE id=$1`,
                  [person.contact_id,selectedPatientName]);
                await client.query(`UPDATE appointment_offers SET redeemed_at=now(),
                  fulfilled_appointment_id=$2 WHERE id=$1`,[offerId,booked.id]);
                await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE
                  conversation_id=$1 AND id<>$2 AND redeemed_at IS NULL`,[current.conversation_id,offerId]);
                if(quoteId) await client.query(`UPDATE v2_quotes SET status='accepted',
                  updated_at=now() WHERE id=$1`,[quoteId]);
                newBooking=booked.id;appointmentId=booked.id;stage='idle';pendingConfirmation=null;
                response=`¡Listo, ${selectedPatientName!.split(' ')[0]}! Tu cita de ${facts.items.map(x=>x.name).join(' y ')} quedó confirmada para ${localDateTime(offer.rows[0]!.starts_at)}. Total: ${money(facts.total)}. Por este chat puedes consultarla o pedir un cambio. ¡Gracias por confiar en SAINSA IPS!`;
              }
            }
          }else if(/^(no|cambiar|otra hora|otra fecha)/.test(input)){
            pendingConfirmation=null;stage='booking_date';
            response='Claro, ajustemos la cita. ¿Qué fecha u horario prefieres?';
          }else{
            stage='confirm_booking';response='¿Confirmas los datos de la cita? Responde «sí, confirmo» o dime qué deseas cambiar.';
          }
        }
        const paging=choosing&&moreSlots&&!newDate;
        const lastMinute=paging&&typeof state.pending_confirmation?.afterMinute==='number'
          ?state.pending_confirmation.afterMinute:null;
        if(!response&&choosing&&!moreSlots&&!period&&!newDate&&!(geo&&addressInput)){
          const offers=await client.query<{id:string;starts_at:Date}>(`SELECT id,starts_at
            FROM appointment_offers WHERE conversation_id=$1 AND contact_id=$2
            AND consumer_version=2 AND expires_at>now() AND redeemed_at IS NULL
            AND appointment_id IS NULL ORDER BY starts_at LIMIT 3`,[current.conversation_id,person.contact_id]);
          const interactiveId=typeof current.metadata?.interactiveId==='string'
            ?current.metadata.interactiveId:'';
          const buttonId=/^offer:([0-9a-f-]{36})$/i.exec(interactiveId)?.[1];
          const ordinal=/^[1-3]$/.test(input)?Number(input)-1:-1;
          const minutes=desiredMinutes(current.body);
          const chosen=interactiveId.startsWith('offer:')
            ?offers.rows.find(row=>row.id===buttonId)
            :ordinal>=0?offers.rows[ordinal]:offers.rows.find(row=>
              minutes!==null&&slotMinutes(row.starts_at)===minutes);
          if(!chosen&&minutes!==null&&!interactiveId&&ordinal<0){
            // A typed time can be outside the three displayed slots. Recheck the full day.
            pendingConfirmation=null;
          }else if(!chosen){
            stage='select_time';response=interactiveId.startsWith('offer:')
              ?'Ese horario ya no está disponible. Dime qué fecha prefieres y busco opciones nuevas.'
              :'No identifiqué ese horario entre los disponibles. Puedes responder con la hora o con el número de la opción que prefieres.';
          }else{
            pendingConfirmation={offerId:chosen.id};
            stage=selectedPatientName?'collect_address':'collect_name';
            if(!selectedPatientName) response=`Perfecto, ${localTime(chosen.starts_at)}. ¿Me confirmas el nombre completo del paciente?`;
          }
        }
        if(!response&&selectedServices.length&&requestedDate&&
            pendingConfirmation?.offerId&&selectedPatientName&&
            (kind==='sede'||selectedAddress)){
          const facts=await bookingFacts(client,selectedServices,kind,selectedCoverageZoneId);
          const offer=await client.query<{starts_at:Date}>(`SELECT starts_at FROM appointment_offers
            WHERE id=$1 AND expires_at>now()`,[pendingConfirmation.offerId]);
          if(!offer.rowCount){stage='booking_date';pendingConfirmation=null;
            response='Ese horario venció. Busquemos uno nuevo.';}
          else{
            const created=await client.query<{id:string}>(`INSERT INTO v2_quotes
              (contact_id,conversation_id,modality,coverage_zone_id,home_address)
              VALUES($1,$2,$3,$4,$5) RETURNING id`,[person.contact_id,
              current.conversation_id,kind,selectedCoverageZoneId,selectedAddress]);
            quoteId=created.rows[0]!.id;
            for(const item of facts.items) await client.query(`INSERT INTO v2_quote_items
              (quote_id,service_id,unit_price_cents) VALUES($1,$2,$3)`,
              [quoteId,item.id,item.price_cents]);
            pendingConfirmation={...pendingConfirmation,totalCents:facts.total,
              durationMinutes:facts.duration};
            stage='confirm_booking';
            response=`Antes de confirmar, revisa tu cita:\nPaciente: ${selectedPatientName}\nExámenes: ${facts.items.map(x=>x.name).join(', ')}\nModalidad: ${kind==='sede'?'en sede':'a domicilio'}\nFecha y hora: ${localDateTime(offer.rows[0]!.starts_at)}`+
              (kind==='domicilio'?`\nDirección: ${selectedAddress}\nDesplazamiento: ${money(facts.travelFee)}`:'')+
              `\nTotal: ${money(facts.total)}\n¿Confirmas la cita?`;
          }
        }
        if(!response&&pendingConfirmation?.offerId&&selectedPatientName&&kind==='domicilio'&&!selectedAddress){
          stage='collect_address';response='Gracias. ¿Cuál es la dirección completa donde tomaremos la muestra?';
        }
        if(!response&&!selectedServices.length){
          stage='select_service';response='¡Claro! ¿Qué examen o paquete te gustaría agendar?';
        }else if(!response&&kind==='domicilio'&&!selectedCoverageZoneId){
          stage='coverage_zone';response=geo?'¿Me indicas la dirección completa y el municipio del domicilio?':'Con gusto vamos a tu domicilio. ¿En qué municipio y barrio te encuentras? Así verifico cobertura y el valor total.';
        }else if(!response&&!requestedDate){
          stage='booking_date';
          if(kind==='domicilio'){
            const facts=await bookingFacts(client,selectedServices,kind,selectedCoverageZoneId,true);
            const quote=quoteSummary(facts,id);response=quote.text;replyButtons=quote.buttons;
            stage=facts.needsReview?'visit_review':'home_quote';pendingConfirmation={visitKey:id,total:facts.total};
          }else if(catalogCandidates.length){
            const facts=await bookingFacts(client,selectedServices,kind,null);
            response=`¡Claro! En SAINSA IPS ofrecemos ${facts.items.map(x=>x.name).join(', ')}. ¿Qué fecha te gustaría para la cita?`;
          }else response='¿Qué fecha te gustaría para la cita? Si prefieres, también puedo buscar para mañana.';
        }else if(!response){
          if(kind==='sede'&&!selectedLocation){
            const locations=await client.query<{id:string;name:string}>(
              'SELECT id,name FROM locations WHERE active=true ORDER BY name LIMIT 10');
            if(locations.rowCount===1) selectedLocation=locations.rows[0]!.id;
            else {const choice=locations.rows.find(x=>input.includes(normalized(x.name)));
              if(choice) selectedLocation=choice.id;
              else{stage='select_location';response=`¿En cuál sede prefieres la cita? ${locations.rows.map(x=>x.name).join(', ')}.`;}}
          }
          if(!response){
            const facts=await bookingFacts(client,selectedServices,kind,selectedCoverageZoneId);
            const available=await findAvailability({kind,date:requestedDate!,
              serviceId:selectedServices.length===1?selectedServices[0]:undefined,
              locationId:selectedLocation??undefined,
              durationMinutes:facts.duration});
            const requestedTime=geo&&addressInput?null:desiredMinutes(current.body);
            const allSlots=(available.items as Array<{rule_id:string;starts_at:Date}>)
              .filter((row,i,rows)=>i===0||row.starts_at.getTime()!==rows[i-1]!.starts_at.getTime());
            const preference=period??(paging?state.pending_confirmation?.period:null);
            const preferredSlots=preference?allSlots.filter(slot=>
              preference==='tarde'?slotMinutes(slot.starts_at)>=720:slotMinutes(slot.starts_at)<720):allSlots;
            const fallback=Boolean(!paging&&preference&&!preferredSlots.length&&allSlots.length);
            const matching=fallback?allSlots:preferredSlots;
            // Older conversations have offers but no cursor. Their first three slots were visible.
            const after=paging?(lastMinute??(matching[2]?slotMinutes(matching[2].starts_at):-1)):-1;
            const remaining=matching.filter(slot=>slotMinutes(slot.starts_at)>after);
            const exactSlot=remaining.find(slot=>slotMinutes(slot.starts_at)===requestedTime);
            const slots=exactSlot?[exactSlot]:remaining.slice(0,3);
            if(!slots.length&&paging){
              stage='select_time';
              response='No hay más cupos en esa franja. Puedes elegir una de las últimas opciones, escribir otra hora o pedirme otra fecha.';
            }
            else{
              await client.query(`UPDATE appointment_offers SET expires_at=now() WHERE conversation_id=$1
                AND consumer_version=2 AND redeemed_at IS NULL`,[current.conversation_id]);
              const offers:Array<{id:string;starts_at:Date}>=[];
              for(const slot of slots){
                for(let retry=0;retry<5;retry++){
                  const code=String(randomInt(100000,1000000));
                  try{
                    await client.query('SAVEPOINT guided_offer');
                    const inserted=await client.query<{id:string}>(`INSERT INTO appointment_offers
                      (code,contact_id,conversation_id,service_id,rule_id,starts_at,address,
                      coverage_zone_id,consumer_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,2)
                      RETURNING id`,[code,person.contact_id,current.conversation_id,
                      selectedServices[0],slot.rule_id,slot.starts_at,selectedAddress,
                      selectedCoverageZoneId]);
                    await client.query('RELEASE SAVEPOINT guided_offer');
                    offers.push({id:inserted.rows[0]!.id,starts_at:slot.starts_at});break;
                  }catch(error){await client.query('ROLLBACK TO SAVEPOINT guided_offer');
                    if((error as {code?:string}).code!=='23505'||retry===4) throw error;}
                }
              }
              if(!offers.length){
                if(selectedServices.length>1){
                  stage='shared_duration_handoff';nextIntent='human_handoff';
                  response='No encontré un cupo que alcance para todos esos exámenes. Te comunico con Recepción para organizar la cita completa.';
                  await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,
                    updated_at=now() WHERE id=$1`,[current.conversation_id]);
                  await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
                    consumer_version,priority) VALUES('staff.notification',$1,$2,2,20)
                    ON CONFLICT(dedupe_key) DO NOTHING`,[`v2-duration:${id}`,
                    JSON.stringify({conversationId:current.conversation_id,reason:'composite_duration'})]);
                }else{stage='booking_date';
                  response='No encontré cupos para ese día. ¿Probamos otra fecha?';}
              }
              else{
                const exact=offers.find(row=>requestedTime!==null&&slotMinutes(row.starts_at)===requestedTime);
                if(exact){pendingConfirmation={offerId:exact.id};stage='collect_name';
                  response=`Sí, tenemos ${localTime(exact.starts_at)}. ¿Me confirmas el nombre completo del paciente?`;}
                else{stage='select_time';
                  pendingConfirmation={afterMinute:slotMinutes(offers[offers.length-1]!.starts_at),
                    period:fallback?null:preference};
                  replyButtons=offers.map(row=>({id:`offer:${row.id}`,
                    title:localTime(row.starts_at)}));
                  response=(fallback?'No hay cupos en la '+preference+' para esa fecha. Como alternativa, ':'')+
                    (paging?'Estos son otros horarios para ':fallback?'tengo estos horarios para ':'Tengo estos horarios para ')+
                    requestedDate+'. ¿Cuál te queda mejor?'+
                    (remaining.length>3?' Si quieres ver otros, responde «Más horarios».':'');
                  if(requestedTime!==null) response='La hora que pediste no está disponible. '+response;}
              }
            }
          }
        }
        } catch(error){
          if(!(error instanceof ApiError)||error.statusCode!==409) throw error;
          pendingConfirmation=null;
          if(/cupo|horario/.test(error.message)){
            stage='booking_date';
            response='Ese horario dejó de estar disponible. ¿Qué otra fecha u hora te gustaría?';
          }else{
            stage='booking_handoff';nextIntent='human_handoff';
            response=`${error.message}. Te comunico con Recepción para resolverlo y ayudarte a agendar.`;
            await client.query(`UPDATE conversations SET mode='human',assigned_to=NULL,
              updated_at=now() WHERE id=$1`,[current.conversation_id]);
            await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,
              consumer_version,priority) VALUES('staff.notification',$1,$2,2,20)
              ON CONFLICT(dedupe_key) DO NOTHING`,[`v2-booking-review:${id}`,
              JSON.stringify({conversationId:current.conversation_id,reason:'booking_validation'})]);
          }
        }
      } else if (nextIntent==='exam_search') {
        requestedDate=dateFromMessage(current.body);
        if(referenceMatches.length&&!catalogCandidates.length){
          const names=referenceMatches.map(item=>item.reference.name);
          response=names.length>1
            ? /\b(hacen|ofrecen|realizan)\b/.test(input)&&
                !/\b(precio|costo|tarifa|cuanto)\b/.test(input)
              ? `Sí, contamos con estas opciones en el catálogo: ${names.join('; ')}. ¿Cuál te interesa? Así podemos ayudarte a agendarla.`
              : `Encontré estas opciones: ${names.join('; ')}. ¿Cuál necesitas? Recepción puede confirmar la tarifa y ayudarte a agendar.`
            : /\bdomicilio\b/.test(input)
              ? `Sí, ofrecemos ${names[0]}. Recepción puede confirmar la toma a domicilio, el valor y ayudarte a reservar.`
              : /\bpreparacion\b/.test(input)
                ? `${names[0]} figura en el catálogo publicado. No tengo una preparación aprobada para indicarte; Recepción puede confirmarla.`
                : /\b(hacen|ofrecen|realizan)\b/.test(input)
                  ? `Sí, ofrecemos ${names[0]}. Recepción puede confirmar su tarifa y ayudarte a agendar. ¿Quieres que te comunique?`
                  : `Encontré ${names[0]}. Su tarifa aún no está cargada; Recepción puede confirmarla y ayudarte a agendar. ¿Quieres que te comunique?`;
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
          const services=await client.query<{id:string;name:string;price_cents:string;
            is_test:boolean;preparation:string;preparation_approved:boolean}>(
            `SELECT s.id,s.name,(s.price_cop*100)::bigint::text AS price_cents,
              s.is_test,s.preparation,COALESCE(e.preparation_approved,false) AS preparation_approved
             FROM services s LEFT JOIN v2_exams e ON e.service_id=s.id
             WHERE s.id=ANY($1::uuid[]) AND s.active=true ORDER BY s.name`,[selectedServices]);
          if (services.rows.length!==selectedServices.length) {
            response='Uno de los exámenes ya no está disponible. Indícame cuáles deseas cotizar.';
          } else if (services.rows.some(row=>row.is_test)) {
            const names=services.rows.map(row=>row.name).join(', ');
            response=/\bdomicilio\b/.test(input)
                  ? `${names} figura en el catálogo. Recepción puede confirmar la toma a domicilio y ayudarte a agendar.`
              : /\bpreparacion\b/.test(input)
                ? `${names} figura en el catálogo. No tengo una preparación aprobada para indicarte; Recepción puede confirmarla.`
                : /\b(hacen|ofrecen|realizan)\b/.test(input)
                  ? `Sí, ofrecemos ${names}. Recepción puede confirmar la tarifa y ayudarte a agendar. ¿Quieres que te comunique?`
                  : `Encontré ${names}. La tarifa aún no está cargada; Recepción puede confirmarla y ayudarte a agendar. ¿Quieres que te comunique?`;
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
            const names=services.rows.map(row=>row.name).join(', ');
            response=services.rows.length===1
              ?`¡Claro! ${names} cuesta ${money(total)}.`
              :`¡Claro! ${names} tienen un valor total de ${money(total)}.`;
            if(services.rows.length===1&&services.rows[0]!.preparation_approved&&
                services.rows[0]!.preparation?.trim())
              response+=` Preparación indicada por SAINSA: ${services.rows[0]!.preparation.trim().slice(0,300)}`;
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
            stage='offer_booking';
            if(selectedModality==='domicilio'){
              if(!selectedCoverageZoneId) response+=geo?' ¿Me indicas dirección y municipio para calcular el desplazamiento?':' Para calcular el desplazamiento y el total a domicilio, ¿en qué municipio y barrio te encuentras?';
              else{
                const fee=await client.query<{fee_cents:string}>(
                  'SELECT fee_cents::text FROM v2_coverage_zones WHERE id=$1 AND active=true',
                  [selectedCoverageZoneId]);
                response+=fee.rowCount?` El desplazamiento cuesta ${money(Number(fee.rows[0]!.fee_cents))}; total ${money(total+Number(fee.rows[0]!.fee_cents))}. ¿Te gustaría agendar?`:
                  ' Recepción puede confirmar la cobertura actual. ¿Quieres que te comunique?';
              }
            } else response+=' ¿Te gustaría que busquemos una cita en sede o a domicilio?';
          }
          if (requestedDate) {
            stage='offer_booking';
            response+=' Para reservar, confirma si deseas sede o domicilio.';
          }
        }
      } else if (nextIntent==='faq') {
        if(homeHoursQuery){
          const hours=(await client.query('SELECT hours FROM home_schedule')).rows[0]?.hours;
          response='Horarios de domicilios\n'+['lunes','martes','miércoles','jueves','viernes','sábado','domingo']
            .map(day=>day+': '+(hours?.[day]??'Cerrado')).join('\n');
        } else if (/\b(sede|ubicacion|direccion|horarios?)\b/.test(input)||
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
      if(response.endsWith('¿Quieres que te comunique?'))stage='offer_handoff';
      // A reply and the state transition are committed together. Retrying this message
      // cannot enqueue a second WhatsApp event.
      await client.query(`UPDATE conversation_state SET current_intent=$2,pending_intents=$3,
        conversation_stage=$4,appointment_id=$5,requested_date=$6,
        conversation_mode=$7,selected_services=$8,selected_modality=$9,selected_location=$10,
        pending_confirmation=$11,quote_id=$12,last_topic=$13,
        selected_coverage_zone_id=$14,selected_address=$15,selected_patient_name=$16,
        last_topic_updated_at=CASE WHEN last_topic IS DISTINCT FROM $13::jsonb
          THEN now() ELSE last_topic_updated_at END,
        state_version=state_version+1,last_interaction=now(),updated_at=now()
        WHERE conversation_id=$1`,[current.conversation_id,nextIntent,
        pausedBooking?[state.current_intent]:
          ['exam_search','faq'].includes(nextIntent)&&suspendedBooking
            ?[suspendedBooking]:intents.slice(1),pausedBooking?state.conversation_stage:stage,
        appointmentId,pausedBooking?state.requested_date:requestedDate,
        nextIntent==='human_handoff'?'human':'bot',selectedServices,
        selectedModality,selectedLocation,JSON.stringify(pendingConfirmation),quoteId,
        JSON.stringify(topic),selectedCoverageZoneId,selectedAddress,selectedPatientName]);
      await client.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
        VALUES('whatsapp.assistant.reply',$1,$2,2,10) ON CONFLICT(dedupe_key) DO NOTHING`,
        [`v2-reply:${id}`,JSON.stringify({messageId:id,conversationId:current.conversation_id,
          to:person.phone_e164,text:response,buttons:replyButtons,newBooking,contactId:person.contact_id,
          handoff:nextIntent==='human_handoff'})]);
      if(newBooking)await requestConsent(client,person.contact_id,person.phone_e164,newBooking,false,'v2-reply:'+id);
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
