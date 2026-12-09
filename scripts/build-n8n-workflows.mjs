import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const output = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
const expr = (source) => '={{ ' + source + ' }}';
const stableId = (name) => {
  const h = createHash('sha256').update('sainsa-n8n:' + name).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
};
const nodes = (name, list, links) => ({
  name, active: false, nodes: list, connections: links, settings: {
    executionOrder: 'v1', timezone: 'America/Bogota', saveExecutionProgress: true,
    saveManualExecutions: true, saveDataErrorExecution: 'all', saveDataSuccessExecution: 'none'
  }, pinData: {}, tags: []
});
const node = (name, type, typeVersion, parameters, x, y, extra={}) => ({
  id: stableId(name), name, type, typeVersion, position: [x,y], parameters, ...extra
});
const code = (name, jsCode, x, y) => node(name,'n8n-nodes-base.code',2,{jsCode},x,y);
const apiBase = "$env.SAINSA_API_BASE.replace(/[/]$/, '')";
const api = (name, method, path, x, y, body, extra={}) => {
  const parameters = {
    method, url: expr(apiBase + ' + ' + path), sendHeaders: true,
    headerParameters: {parameters:[{name:'X-Workflow-Secret',value:expr('$env.SAINSA_WORKFLOW_SECRET')}]},
    options: {}
  };
  if (body) Object.assign(parameters,{sendBody:true,specifyBody:'json',jsonBody:expr('JSON.stringify(' + body + ')')});
  return node(name,'n8n-nodes-base.httpRequest',4.2,parameters,x,y,extra);
};
const openai = (name, path, payload, x, y) => node(name,'n8n-nodes-base.httpRequest',4.2,{
  method:'POST',url:'https://api.openai.com/v1/'+path,
  authentication:'predefinedCredentialType',nodeCredentialType:'openAiApi',
  sendBody:true,specifyBody:'json',jsonBody:expr('JSON.stringify('+payload+')'),options:{}
},x,y,{credentials:{openAiApi:{id:'SELECT_IN_N8N',name:'OpenAi account'}}});
const safeQuestion = "String($('Bot Gate').first().json.body).replace(/[0-9]{8,}/g,'[celular]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}/g,'[correo]')";
const pilotCalendars = {
  sede: '73b6dd92334b25014358b8646d234f46865d5e1593ff7a3ef693650bd100c820@group.calendar.google.com',
  domicilio: '8838229b1b3bef1ca1eee5ef3824839226e60df6fe07b19e2061be54fab7416c@group.calendar.google.com'
};
const pilotCalendarRoute = expr(`$('Calendar Appointment').first().json.appointment.kind === 'sede' ? '${pilotCalendars.sede}' : '${pilotCalendars.domicilio}'`);
const wa = (name, parameters, x, y, extra={}) => node(name,'n8n-nodes-base.whatsApp',1.1,{
  resource:'message',phoneNumberId:expr('$env.SAINSA_WA_PHONE_ID'),
  ...parameters
},x,y,{credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},...extra});
const calendar = (name, parameters, x, y, extra={}) => node(name,'n8n-nodes-base.googleCalendar',1.3,{
  resource:'event',calendar:{mode:'id',value:pilotCalendarRoute},
  ...parameters
},x,y,{credentials:{googleCalendarOAuth2Api:{id:'SELECT_IN_N8N',name:'Google Calendar account'}},...extra});
const links = {};
function connect(from,to,output=0){
  links[from] ??= {main:[]};
  links[from].main[output] ??= [];
  links[from].main[output].push({node:to,type:'main',index:0});
}
function resetLinks(){for(const key of Object.keys(links)) delete links[key];}
function snapshotLinks(){return structuredClone(links);}

const inbound = [];
inbound.push(node('SAINSA WhatsApp Trigger','n8n-nodes-base.whatsAppTrigger',1,
  {updates:['messages'],options:{messageStatusUpdates:[]}},-1280,0,
  {credentials:{whatsAppTriggerApi:{id:'SELECT_IN_N8N',name:'WhatsApp OAuth account 2'}}}));
inbound.push(code('Normalize Incoming',String.raw`
const out=[];
for (const item of $input.all()) {
  const value=item.json;
  for (const message of value.messages||[]) {
    const raw=message.text?.body||message.button?.text||message.interactive?.button_reply?.title||'';
    const digits=String(message.from||'').replace(/\D/g,'');
    if (!message.id || !digits || !raw.trim()) continue;
    out.push({json:{externalId:message.id,phone:'+'+digits,
      name:value.contacts?.[0]?.profile?.name||'Contacto WhatsApp',
      body:raw.trim().slice(0,4096)}});
  }
}
return out;`, -1050,0));
inbound.push(api('Record Incoming','POST',"'/api/integration/inbound'",-830,0,
  "$('Normalize Incoming').first().json"));
inbound.push(code('Bot Gate',String.raw`
const inbound=$('Normalize Incoming').first().json;
const recorded=$input.first().json;
if (recorded.duplicate || recorded.mode!=='bot' || recorded.resultNoticeId) return [];
return [{json:{...inbound,conversationId:recorded.conversationId,contactId:recorded.contactId}}];`, -610,0));
inbound.push(code('Code Choice Only',String.raw`
const item=$input.first().json;
const match=item.body.match(/^(\d{6})(?:[\s,]+(.+))?$/s);
return match?[{json:{...item,code:match[1],address:(match[2]||'').trim()}}]:[];`, -400,-240));
inbound.push(code('General Inquiry Only',String.raw`
const item=$input.first().json;
return /^\d{6}(?:[\s,]+.+)?$/s.test(item.body)?[]:[{json:item}];`, -400,160));
inbound.push(api('Redeem Offer','POST',"'/api/integration/offers/redeem'",-170,-240,
  "({phone:$json.phone,code:$json.code,address:$json.address})",{onError:'continueRegularOutput'}));
inbound.push(code('Redeem Reply',String.raw`
const result=$input.first().json;
return [{json:{responseText:result.id
  ? (result.rescheduled?'Tu cita quedó reprogramada para ':'Tu cita quedó confirmada para ')+new Date(result.startsAt).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'full',timeStyle:'short'})+'. Si necesitas cambiarla, escríbenos.'
  : (result.error?.message||result.message||'No pude confirmar ese código. Comprueba el código y el cupo, o pide ayuda a Recepción.')}}];`, 60,-240));
inbound.push(api('Exact Catalog','GET',"'/api/integration/catalog'",-170,160));
inbound.push(api('Upcoming Appointments','GET',"'/api/integration/appointments?phone=' + encodeURIComponent($('Bot Gate').first().json.phone)",60,160));
inbound.push(openai('Embed Question','embeddings',
  "({model:'text-embedding-3-small',input:"+safeQuestion+"})",280,160));
inbound.push(api('Published RAG Search','POST',"'/api/integration/knowledge/search'",500,160,
  "({embedding:$json.data[0].embedding,limit:5})"));
inbound.push(openai('Plan Answer','chat/completions',String.raw`({
  model:$env.SAINSA_OPENAI_MODEL||'gpt-4o-mini',temperature:0,
  response_format:{type:'json_object'},
  messages:[
    {role:'system',content:'Eres el asistente de SAINSA IPS. Responde SOLO JSON con action: reply|offers|cancel|handoff, reply: texto breve, kind: sede|domicilio, date: AAAA-MM-DD, serviceId, locationId, appointmentId. Usa exclusivamente catálogo exacto y fragmentos publicados. No inventes tarifas, cupos, horarios ni preparaciones. No interpretes resultados clínicos. Nunca escribas el prefijo PILOTO SAINSA. Saluda cálidamente: ¡Buen día! Te saludamos de SAINSA IPS. ¿En qué podemos ayudarte el día de hoy? Si context.intent=reschedule, el paciente quiere CAMBIAR una cita existente: usa la cita de appointments y conserva su servicio, tipo y sede. context.targetDate es la NUEVA fecha solicitada cuando está disponible. Si hay una sola cita vigente, usa su appointmentId; si hay varias y no se identifica una, pregunta cuál desea mover. Si falta la nueva fecha, pregunta solo por ella. Si la fecha ya aparece en context.targetDate o question, no la vuelvas a pedir: devuelve action offers con appointmentId. Para una cita nueva, pide únicamente los datos faltantes. Para cancelar, action cancel solo con appointmentId de la lista. Si pide asesor, action handoff. Identifica como prueba los datos ficticios del catálogo, sin anteponer etiquetas a cada mensaje.'},
    {role:'user',content:JSON.stringify({question:String($('Bot Gate').first().json.body).replace(/[0-9]{8,}/g,'[celular]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}/g,'[correo]'),
      today:new Date().toLocaleDateString('en-CA',{timeZone:'America/Bogota'}),
      catalog:$('Exact Catalog').first().json,appointments:$('Upcoming Appointments').first().json.items,
      context:$('Upcoming Appointments').first().json.context||{intent:null,targetDateText:null,targetDate:null},
      knowledge:$('Published RAG Search').first().json.items})}
  ]})`,720,160));
inbound.push(code('Validated Plan',String.raw`
let raw;
try { raw=JSON.parse($input.first().json.choices?.[0]?.message?.content||'{}'); }
catch { raw={}; }
const catalog=$('Exact Catalog').first().json;
const appointmentData=$('Upcoming Appointments').first().json;
const appointments=appointmentData.items||[];
const context=appointmentData.context||{};
const question=String($('Bot Gate').first().json.body||'').trim();
const normalizedQuestion=question.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const greeting=/^(hola|buen(?:os|as)?(?: dias| tardes| noches)?|saludos|hey)[!¡.,\s]*$/i.test(normalizedQuestion);
const wantsHuman=/\b(asesor|humano|recepcion|persona)\b/i.test(normalizedQuestion);
const validService=new Set((catalog.services||[]).map(x=>x.id));
const validLocation=new Set((catalog.locations||[]).map(x=>x.id));
let original=appointments.find(x=>x.id===raw.appointmentId);
let action=['reply','offers','cancel','handoff'].includes(raw.action)?raw.action:'handoff';
const date=String(context.intent==='reschedule'&&context.targetDate?context.targetDate:raw.date||'');
let kind=raw.kind==='domicilio'?'domicilio':raw.kind==='sede'?'sede':null;
let reply=String(raw.reply||'').replace(/^\s*\[?PILOTO SAINSA\]?\s*/i,'').slice(0,800);
if (greeting) {
  action='reply';
  reply='¡Buen día! Te saludamos de SAINSA IPS. ¿En qué podemos ayudarte el día de hoy?';
} else if (wantsHuman) {
  action='handoff';
} else if (context.intent==='reschedule') {
  if (!original && appointments.length===1) original=appointments[0];
  if (!original) {
    action='reply';
    reply=appointments.length?'Tienes varias citas vigentes. ¿Cuál deseas cambiar? Indícame el servicio o la fecha de la cita.':'No encuentro una cita vigente para cambiar. Si ya la agendaste, pide ayuda a Recepción.';
  } else if (!context.targetDateText || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    action='reply';
    reply='¿Para qué nueva fecha deseas mover tu cita de '+(original.service_name||'laboratorio')+'?';
  } else {
    action='offers';
    kind=original.kind;
  }
}
if (action==='offers' && (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Date.parse(date+'T12:00:00Z')<Date.now()-86400000 || (original && original.kind!==kind))) action='reply';
if (action==='cancel' && !original) action='reply';
if (!greeting && context.intent==='reschedule' && action==='reply' && original && context.targetDateText && /^\d{4}-\d{2}-\d{2}$/.test(date)) reply='Esa fecha no está disponible. Indícame otra fecha para mover tu cita.';
return [{json:{action,reply:reply||'Indica el servicio, tipo de atención y la fecha que deseas, o pide hablar con Recepción.',
  kind,date,serviceId:original?.service_id||(validService.has(raw.serviceId)?raw.serviceId:null),
  locationId:original?.location_id||(validLocation.has(raw.locationId)?raw.locationId:null),
  appointmentId:original?.id||null}}];`,940,160));
for (const [name,action,y] of [
  ['Reply Plan','reply',-60],['Offer Plan','offers',100],['Cancel Plan','cancel',260],['Handoff Plan','handoff',420]
]) inbound.push(code(name,
  "const p=$input.first().json; return p.action==='"+action+"'?[{json:p}]:[];",1160,y));
inbound.push(api('Create Offers','POST',"'/api/integration/offers'",1380,100,
  "({phone:$('Bot Gate').first().json.phone,kind:$json.kind,date:$json.date,serviceId:$json.serviceId,locationId:$json.locationId,appointmentId:$json.appointmentId})",
  {onError:'continueRegularOutput'}));
inbound.push(code('Offers Reply',String.raw`
const r=$input.first().json;
return [{json:{responseText:r.message||r.error?.message||'No pude consultar esos cupos. Indica otra fecha o pide ayuda a Recepción.'}}];`,1600,100));
inbound.push(api('Cancel Appointment','POST',"'/api/integration/appointments/' + $('Validated Plan').first().json.appointmentId + '/cancel'",1380,260,
  "({phone:$('Bot Gate').first().json.phone})",{onError:'continueRegularOutput'}));
inbound.push(code('Cancel Reply',String.raw`
const r=$input.first().json;
return [{json:{responseText:r.ok?'Tu cita quedó cancelada.':'No pude cancelar la cita. '+(r.error?.message||'Pide ayuda a Recepción.')}}];`,1600,260));
inbound.push(api('Human Handoff','POST',"'/api/integration/conversations/' + $('Bot Gate').first().json.conversationId + '/handoff'",1380,420,
  '({})',{onError:'continueRegularOutput'}));
inbound.push(code('Handoff Reply',String.raw`
return [{json:{responseText:'Te conectaremos con Recepción. El asistente queda en pausa hasta que el asesor cierre o devuelva la conversación.'}}];`,1600,420));
inbound.push(code('Direct Reply',String.raw`
return [{json:{responseText:$input.first().json.reply}}];`,1380,-60));
inbound.push(code('Response',String.raw`
return $input.all().map(item=>({json:{responseText:String(item.json.responseText||'Pide ayuda a Recepción.').replace(/^\s*\[?PILOTO SAINSA\]?\s*/i,'').slice(0,1500)}}));`,1820,100));
inbound.push(wa('Send Assistant Reply',{
  operation:'send',messageType:'text',recipientPhoneNumber:expr("$('Bot Gate').first().json.phone"),
  textBody:expr("$('Response').first().json.responseText")
},2040,100));
inbound.push(api('Log Assistant Reply','POST',"'/api/integration/outbound'",2260,100,
  "({phone:$('Bot Gate').first().json.phone,externalId:$json.messages?.[0]?.id,body:$('Response').first().json.responseText})",
  {onError:'continueRegularOutput'}));

connect('SAINSA WhatsApp Trigger','Normalize Incoming');
connect('Normalize Incoming','Record Incoming');
connect('Record Incoming','Bot Gate');
connect('Bot Gate','Code Choice Only');connect('Bot Gate','General Inquiry Only');
connect('Code Choice Only','Redeem Offer');connect('Redeem Offer','Redeem Reply');
connect('Redeem Reply','Response');
connect('General Inquiry Only','Exact Catalog');
connect('Exact Catalog','Upcoming Appointments');
connect('Upcoming Appointments','Embed Question');
connect('Embed Question','Published RAG Search');
connect('Published RAG Search','Plan Answer');
connect('Plan Answer','Validated Plan');
for(const branch of ['Reply Plan','Offer Plan','Cancel Plan','Handoff Plan']) connect('Validated Plan',branch);
connect('Reply Plan','Direct Reply');connect('Direct Reply','Response');
connect('Offer Plan','Create Offers');connect('Create Offers','Offers Reply');connect('Offers Reply','Response');
connect('Cancel Plan','Cancel Appointment');connect('Cancel Appointment','Cancel Reply');connect('Cancel Reply','Response');
connect('Handoff Plan','Human Handoff');connect('Human Handoff','Handoff Reply');connect('Handoff Reply','Response');
connect('Response','Send Assistant Reply');connect('Send Assistant Reply','Log Assistant Reply');
const inboundFlow=nodes('SAINSA | WhatsApp entrante y asistente | PILOTO',inbound,snapshotLinks());
resetLinks();

const worker=[];
worker.push(node('Every Minute','n8n-nodes-base.scheduleTrigger',1.2,
  {rule:{interval:[{field:'minutes',minutesInterval:1}]}},-1200,0));
worker.push(api('Claim Event','POST',"'/api/integration/outbox/claim'",-980,0,'({})'));
worker.push(code('Event',String.raw`
const item=$input.first().json.item;
return item?[{json:item}]:[];`, -760,0));
for (const [name,kind,y] of [
  ['Calendar Upsert Only','calendar.upsert',-560],['Calendar Delete Only','calendar.delete',-400],
  ['Notice Only','whatsapp.result.notice',-240],['Document Only','whatsapp.document',-80],
  ['Staff Text Only','whatsapp.text',80],['Reindex Only','knowledge.reindex',240]
]) worker.push(code(name,"const e=$input.first().json; return e.kind==='"+kind+"'?[{json:e}]:[];",-540,y));
worker.push(api('Calendar Appointment','GET',"'/api/integration/appointments/' + $('Event').first().json.payload.appointmentId",-300,-480));
worker.push(code('Upsert Calendar Appointment Only',String.raw`
return $('Event').first().json.kind==='calendar.upsert'?$input.all():[];`, -100,-620));
worker.push(code('Delete Calendar Appointment Only',String.raw`
return $('Event').first().json.kind==='calendar.delete'?$input.all():[];`, -100,-340));
worker.push(calendar('Get Calendar Event',{
  operation:'get',eventId:expr("$('Event').first().json.payload.calendarEventId")
},120,-620,{onError:'continueRegularOutput'}));
worker.push(code('Calendar Missing Only',String.raw`
const r=$input.first().json;
return r.error && /404|not found|could not be found|no encontrado/i.test(String(r.error.message||r.error))?[{json:r}]:[];`,340,-720));
worker.push(code('Calendar Exists Only',String.raw`
const r=$input.first().json;
return r.error?[]:[{json:r}];`,340,-580));
worker.push(code('Calendar Lookup Failed Only',String.raw`
const r=$input.first().json;
return r.error && !/404|not found|could not be found|no encontrado/i.test(String(r.error.message||r.error))?[{json:r}]:[];`,340,-440));
const calendarEventId=expr("$('Event').first().json.payload.calendarEventId");
const appt= "$('Calendar Appointment').first().json.appointment";
worker.push(calendar('Create Calendar Event',{
  operation:'create',start:expr(appt+'.starts_at'),end:expr(appt+'.ends_at'),
  additionalFields:{id:calendarEventId,summary:expr("'SAINSA piloto · '+"+appt+".kind"),
    description:expr("'Cita '+"+appt+".id+' · No editar en Calendar'"),
    location:expr(appt+'.location_name || '+appt+'.address || \'\'')}
},560,-720,{onError:'continueRegularOutput'}));
worker.push(calendar('Update Calendar Event',{
  operation:'update',eventId:calendarEventId,
  updateFields:{start:expr(appt+'.starts_at'),end:expr(appt+'.ends_at'),
    summary:expr("'SAINSA piloto · '+"+appt+".kind")}
},560,-580,{onError:'continueRegularOutput'}));
worker.push(calendar('Delete Calendar Event',{
  operation:'delete',eventId:calendarEventId
},120,-340,{onError:'continueRegularOutput'}));
worker.push(wa('Send Result Notice',{
  operation:'sendTemplate',recipientPhoneNumber:expr("$('Event').first().json.payload.to"),
  template:expr('$env.SAINSA_RESULT_TEMPLATE')
},-300,-240,{onError:'continueRegularOutput'}));
worker.push(api('Download Protected PDF','GET',
  "'/api/integration/files/' + $('Event').first().json.payload.fileId + '?eventId=' + $('Event').first().json.id",
  -300,-80,undefined,{onError:'continueRegularOutput'}));
const download=worker.at(-1);
download.parameters.options={response:{response:{responseFormat:'file',outputPropertyName:'data'}}};
worker.push(code('PDF Available Only',String.raw`
const item=$input.first();
return item.binary?.data?[item]:[];`,-60,-120));
worker.push(code('PDF Download Failed Only',String.raw`
const item=$input.first();
return item.binary?.data?[]:[{json:{error:item.json.error||'No se pudo descargar el PDF'}}];`,-60,0));
worker.push(wa('Send Protected PDF',{
  operation:'send',messageType:'document',mediaPath:'useMedian8n',mediaPropertyName:'data',
  recipientPhoneNumber:expr("$('Event').first().json.payload.to")
},160,-120,{onError:'continueRegularOutput'}));
worker.push(wa('Send Staff Text',{
  operation:'send',messageType:'text',recipientPhoneNumber:expr("$('Event').first().json.payload.to"),
  textBody:expr("$('Event').first().json.payload.body")
},-300,80,{onError:'continueRegularOutput'}));
worker.push(api('Published Document','GET',"'/api/integration/knowledge/' + $('Event').first().json.payload.documentId",-300,240));
worker.push(code('Split Document',String.raw`
const d=$input.first().json.document;
const chunks=[];
for (let start=0;start<d.body.length;start+=1500) chunks.push(d.body.slice(start,start+1500));
return [{json:{documentId:d.id,version:d.version,chunks}}];`,-60,240));
worker.push(openai('Embed Published Chunks','embeddings',
  "({model:'text-embedding-3-small',input:$json.chunks})",160,240));
worker.push(code('Pair Chunks And Vectors',String.raw`
const original=$('Split Document').first().json;
const vectors=$input.first().json.data||[];
if (vectors.length!==original.chunks.length) throw Error('Faltan embeddings');
return [{json:{documentId:original.documentId,version:original.version,
  chunks:original.chunks.map((content,i)=>({content,embedding:vectors[i].embedding}))}}];`,380,240));
worker.push(api('Save RAG Chunks','POST',"'/api/integration/knowledge/' + $json.documentId + '/chunks'",600,240,
  '({version:$json.version,chunks:$json.chunks})',{onError:'continueRegularOutput'}));
worker.push(code('Delivery Result',String.raw`
const r=$input.first().json;
const error=r.error;
return [{json:{success:!error,externalId:r.messages?.[0]?.id||r.id||null,
  error:error?String(error.message||error).slice(0,400):null}}];`,820,0));
worker.push(code('Calendar Delete Result',String.raw`
const r=$input.first().json;
const error=r.error;
const message=String(error?.message||error||'');
return [{json:{success:!error||/404|not found|no encontrado/i.test(message),
  externalId:$('Event').first().json.payload.calendarEventId,error:error?message.slice(0,400):null}}];`,600,-340));
worker.push(api('Complete Event','POST',"'/api/integration/outbox/' + $('Event').first().json.id + '/complete'",1040,0,
  '({success:$json.success,externalId:$json.externalId,error:$json.error})'));

connect('Every Minute','Claim Event');connect('Claim Event','Event');
for(const branch of ['Calendar Upsert Only','Calendar Delete Only','Notice Only','Document Only','Staff Text Only','Reindex Only'])
  connect('Event',branch);
connect('Calendar Upsert Only','Calendar Appointment');connect('Calendar Delete Only','Calendar Appointment');
connect('Calendar Appointment','Upsert Calendar Appointment Only');connect('Calendar Appointment','Delete Calendar Appointment Only');
connect('Upsert Calendar Appointment Only','Get Calendar Event');
connect('Get Calendar Event','Calendar Missing Only');connect('Get Calendar Event','Calendar Exists Only');
connect('Get Calendar Event','Calendar Lookup Failed Only');
connect('Calendar Missing Only','Create Calendar Event');connect('Calendar Exists Only','Update Calendar Event');
connect('Create Calendar Event','Delivery Result');connect('Update Calendar Event','Delivery Result');
connect('Calendar Lookup Failed Only','Delivery Result');
connect('Delete Calendar Appointment Only','Delete Calendar Event');connect('Delete Calendar Event','Calendar Delete Result');
connect('Calendar Delete Result','Complete Event');
connect('Notice Only','Send Result Notice');connect('Send Result Notice','Delivery Result');
connect('Document Only','Download Protected PDF');
connect('Download Protected PDF','PDF Available Only');connect('Download Protected PDF','PDF Download Failed Only');
connect('PDF Available Only','Send Protected PDF');connect('Send Protected PDF','Delivery Result');
connect('PDF Download Failed Only','Delivery Result');
connect('Staff Text Only','Send Staff Text');connect('Send Staff Text','Delivery Result');
connect('Reindex Only','Published Document');connect('Published Document','Split Document');
connect('Split Document','Embed Published Chunks');connect('Embed Published Chunks','Pair Chunks And Vectors');
connect('Pair Chunks And Vectors','Save RAG Chunks');connect('Save RAG Chunks','Delivery Result');
connect('Delivery Result','Complete Event');
const workerFlow=nodes('SAINSA | cola WhatsApp Calendar RAG | PILOTO',worker,snapshotLinks());

await mkdir(output,{recursive:true});
for(const [filename,flow] of [
  ['sainsa-whatsapp-inbound.json',inboundFlow],['sainsa-outbox-worker.json',workerFlow]
]) await writeFile(join(output,filename),JSON.stringify(flow,null,2)+'\n','utf8');
process.stdout.write('Generated 2 inactive n8n workflows.\n');
