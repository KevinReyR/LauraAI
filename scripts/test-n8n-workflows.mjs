import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script, createContext } from 'node:vm';

const inbound=JSON.parse(await readFile(new URL('../workflows/sainsa-whatsapp-inbound.json',import.meta.url),'utf8'));
const worker=JSON.parse(await readFile(new URL('../workflows/sainsa-outbox-worker.json',import.meta.url),'utf8'));
function run(flow,name,items,refs={}){
  const node=flow.nodes.find(candidate=>candidate.name===name);
  assert.ok(node,`missing node ${name}`);
  const context=createContext({
    $input:{all:()=>items,first:()=>items[0]},
    $:(source)=>({first:()=>({json:refs[source]}),all:()=>[{json:refs[source]}]}),
    Date,JSON,String,Number,Set,Array,Error
  });
  return new Script('(function(){'+node.parameters.jsCode+'\n})()').runInContext(context);
}
const raw={json:{messages:[{id:'wamid.1',from:'573001234567',text:{body:'  Sí  '}}],
  contacts:[{profile:{name:'Paciente ficticio'}}]}};
const normalized=run(inbound,'Normalize Incoming',[raw]);
assert.equal(normalized[0].json.phone,'+573001234567');
assert.equal(normalized[0].json.body,'Sí');
const normal=normalized[0].json;
assert.equal(run(inbound,'Bot Gate',[{json:{duplicate:true,mode:'bot'}}],{'Normalize Incoming':normal}).length,0);
assert.equal(run(inbound,'Bot Gate',[{json:{duplicate:false,mode:'human'}}],{'Normalize Incoming':normal}).length,0);
assert.equal(run(inbound,'Bot Gate',[{json:{duplicate:false,mode:'bot',resultNoticeId:'notice'}}],{'Normalize Incoming':normal}).length,0);
const gated=run(inbound,'Bot Gate',[{json:{duplicate:false,mode:'bot',conversationId:'conversation'}}],{'Normalize Incoming':normal});
assert.equal(gated[0].json.conversationId,'conversation');
const choice=run(inbound,'Code Choice Only',[{json:{...normal,body:'123456 Carrera 7 # 10-20'}}]);
assert.equal(choice[0].json.code,'123456');
assert.equal(choice[0].json.address,'Carrera 7 # 10-20');
assert.equal(run(inbound,'General Inquiry Only',[{json:{...normal,body:'123456'}}]).length,0);
const refs={'Exact Catalog':{services:[],locations:[]},'Upcoming Appointments':{items:[],context:{intent:null,targetDateText:null}},'Bot Gate':{body:'Necesito una cita'}};
const badCancel=run(inbound,'Validated Plan',[{json:{choices:[{message:{content:JSON.stringify({action:'cancel',appointmentId:'made-up'})}}]}}],refs);
assert.equal(badCancel[0].json.action,'reply');
const validOffer=run(inbound,'Validated Plan',[{json:{choices:[{message:{content:JSON.stringify({action:'offers',kind:'sede',date:'2099-01-10'})}}]}}],refs);
assert.equal(validOffer[0].json.action,'offers');
const appointment={id:'appointment-1',kind:'domicilio',service_id:'hemograma',location_id:null,service_name:'Hemograma',starts_at:'2099-01-10T13:30:00Z'};
const moveRefs={...refs,'Upcoming Appointments':{items:[appointment],context:{intent:'reschedule',targetDateText:null}},'Bot Gate':{body:'Quisiera mover mi cita de mañana'}};
const moveStart=run(inbound,'Validated Plan',[{json:{choices:[{message:{content:JSON.stringify({action:'reply',reply:'¿Qué servicio quieres agendar?',date:'2099-01-10'})}}]}}],moveRefs)[0].json;
assert.equal(moveStart.action,'reply');
assert.match(moveStart.reply,/nueva fecha/);
assert.equal(moveStart.appointmentId,appointment.id);
const moveFollowupRefs={...moveRefs,'Upcoming Appointments':{items:[appointment],context:{intent:'reschedule',targetDateText:'prox viernes',targetDate:'2099-01-16'}},'Bot Gate':{body:'El mismo hemograma'}};
const moveFollowup=run(inbound,'Validated Plan',[{json:{choices:[{message:{content:JSON.stringify({action:'reply',reply:'¿Qué fecha para el hemograma?',kind:'sede'})}}]}}],moveFollowupRefs)[0].json;
assert.equal(moveFollowup.action,'offers');
assert.equal(moveFollowup.appointmentId,appointment.id);
assert.equal(moveFollowup.kind,'domicilio');
assert.equal(moveFollowup.serviceId,'hemograma');
assert.equal(moveFollowup.date,'2099-01-16');
const greeting=run(inbound,'Validated Plan',[{json:{choices:[{message:{content:JSON.stringify({action:'reply',reply:'¿Qué servicio deseas agendar?'})}}]}}],{...moveRefs,'Bot Gate':{body:'Hola'}})[0].json;
assert.match(greeting.reply,/Te saludamos de SAINSA IPS/);
assert.equal(greeting.action,'reply');
assert.equal(run(inbound,'Response',[{json:{responseText:'[PILOTO SAINSA] Hola'}}])[0].json.responseText,'Hola');
assert.equal(run(worker,'Event',[{json:{item:null}}]).length,0);
assert.equal(run(worker,'Event',[{json:{item:{kind:'whatsapp.document',id:'event'}}}])[0].json.id,'event');
const missingCalendarEvent={json:{error:'The resource you are requesting could not be found'}};
assert.equal(run(worker,'Calendar Missing Only',[missingCalendarEvent]).length,1);
assert.equal(run(worker,'Calendar Lookup Failed Only',[missingCalendarEvent]).length,0);
const calendarPermissionError={json:{error:'Permission denied'}};
assert.equal(run(worker,'Calendar Missing Only',[calendarPermissionError]).length,0);
assert.equal(run(worker,'Calendar Lookup Failed Only',[calendarPermissionError]).length,1);
process.stdout.write('Workflow behavior passed: inbound, bot pause, booking code, appointment validation, queue gate and Calendar 404 routing.\n');
