import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';

async function flow(name){return JSON.parse(await readFile(new URL(`../workflows/v2/${name}`,
  import.meta.url),'utf8'));}
async function run(workflow,name,items,refs){
  const item=workflow.nodes.find(node=>node.name===name);
  assert.ok(item,`Missing node ${name}`);
  const fn=new Script(`(async function($input,$){${item.parameters.jsCode}\n})`).runInNewContext();
  return fn({all:()=>items},refs);
}
const orchestrator=await flow('wf-02-ai-orchestrator.json');
const messages=[{json:{id:'a',body:'Hola'}},{json:{id:'b',body:'Necesito cita de hemograma patient@test.invalid'}},
  {json:{id:'c',body:'Quiero mis resultados'}},
  {json:{id:'d',body:'Quisiera hacerme un hemograma, que precio tiene?'}}];
const quick=await run(orchestrator,'Quick Response Only',messages);
const model=await run(orchestrator,'Needs Intent Model',messages);
assert.deepEqual(quick.map(item=>item.json.id),['a','c','d']);
assert.deepEqual(model.map(item=>item.json.id),['b']);
assert.ok(!model[0].json.safeBody.includes('patient@test.invalid'));
const topicInput=await run(orchestrator,'Add Safe Topic to Model Input',[
  {json:{state:{last_topic:{kind:'catalog',label:'tu consulta sobre Hemograma',
    privateField:'never send'}}}}
],()=>({all:()=>[{json:{id:'b',safeBody:'¿Lo hacen?'}}]}));
assert.deepEqual(JSON.parse(JSON.stringify(topicInput[0].json.topic)),
  {kind:'catalog',label:'tu consulta sobre Hemograma'});
assert.ok(!JSON.stringify(topicInput[0].json).includes('never send'));
const classified=[{json:{ai:{intents:['onsite_booking']}}},
  {json:{ai:{intents:['home_booking']}}},
  {json:{ai:{intents:['appointment_reschedule']}}},
  {json:{ai:{intents:['greeting']}}}];
for(const [name,index] of [['On-site Intent Only',0],['Home Intent Only',1],
  ['Management Intent Only',2],['Other Intent Only',3]]){
  const routed=await run(orchestrator,name,classified);
  assert.equal(routed.length,1,`${name} must receive exactly one item`);
  assert.deepEqual(routed[0].json,classified[index].json);
}
for(const [file,route] of [['wf-05-sede-appointments.json','Run On-site Booking'],
  ['wf-06-domicilio-appointments.json','Run Home Booking'],
  ['wf-07-appointment-management.json','Run Appointment Management']]){
  const child=await flow(file);
  assert.ok(orchestrator.nodes.some(node=>node.name===route));
  const action=file.startsWith('wf-07')?'Message Management Only':'Message Action Only';
  assert.equal((await run(child,action,[{json:{action:'message'}}])).length,1);
  assert.equal((await run(child,action,[{json:{action:'offer'}}])).length,0);
}
const dispatcher=await flow('wf-11-outbox-dispatcher.json');
const indexer=await flow('wf-13-knowledge-indexer.json');
const embedding=Array(1536).fill(0.01);
const indexed=await run(indexer,'Validate Embeddings',[
  {json:{data:[{embedding}]}},{json:{data:[{embedding}]}}
],()=>({all:()=>[
  {json:{documentId:'first',version:1,contentHash:'a',chunks:['first body']}},
  {json:{documentId:'second',version:2,contentHash:'b',chunks:['second body']}}
]}));
assert.deepEqual(indexed.map(item=>item.json.documentId),['first','second']);
assert.deepEqual(indexed.map(item=>item.pairedItem.item),[0,1]);
const authorizationInputs=[{json:{authorized:true}},{json:{authorized:false}}];
const claimedEvents=[{json:{id:'staff'}},{json:{id:'reply'}}];
const eventRefs=()=>({all:()=>claimedEvents});
assert.deepEqual((await run(dispatcher,'Authorized V2 Event',authorizationInputs,eventRefs))
  .map(item=>item.json.id),['staff']);
assert.deepEqual((await run(dispatcher,'Obsolete V2 Event',authorizationInputs,eventRefs))
  .map(item=>item.json.id),['reply']);
const reminderNode=dispatcher.nodes.find(node=>node.name==='Send Approved Reminder Template');
assert.equal(reminderNode?.parameters.nodeCredentialType,'whatsAppApi');
const reminderExpression=reminderNode.parameters.jsonBody.slice(4,-3);
for(const [target,field] of [['CO.1794829331833954','recipient'],['+573167468566','to']]){
  const body=JSON.parse(new Script(`(${reminderExpression})`).runInNewContext({
    $json:{payload:{to:target,date:'17/12/2026',time:'08:00 AM',modality:'sede'}},
    $env:{SAINSA_APPOINTMENT_REMINDER_TEMPLATE:'sainsa_recordatorio_cita_v2|es_CO'}}));
  assert.equal(body[field],field==='to'?'573167468566':target);
  assert.equal(body[field==='to'?'recipient':'to'],undefined);
  assert.equal(body.template.name,'sainsa_recordatorio_cita_v2');
  assert.equal(body.template.language.code,'es_CO');
  assert.deepEqual(JSON.parse(JSON.stringify(body.template.components[0].parameters)),[
    {type:'text',text:'17/12/2026'},{type:'text',text:'08:00 AM'},{type:'text',text:'sede'}]);
}
const uploadNode=dispatcher.nodes.find(node=>node.name==='Upload V2 Protected PDF');
assert.equal(uploadNode?.parameters.contentType,'multipart-form-data');
assert.ok(uploadNode?.parameters.bodyParameters.parameters.some(parameter=>
  parameter.name==='file'&&parameter.parameterType==='formBinaryData'&&
  parameter.inputDataFieldName==='data'));
assert.equal(dispatcher.connections['Upload V2 Protected PDF'].main[0][0].node,
  'Send V2 Protected PDF');
const buttonNode=dispatcher.nodes.find(node=>node.name==='Send V2 Hour Buttons');
assert.equal(buttonNode?.parameters.nodeCredentialType,'whatsAppApi');
assert.equal(buttonNode?.credentials.whatsAppApi.name,'WhatsApp account');
for(const name of ['Send V2 Text','Send V2 Hour Buttons']){
  const sender=dispatcher.nodes.find(node=>node.name===name);
  assert.equal(sender?.parameters.nodeCredentialType,'whatsAppApi');
  const expression=sender.parameters.jsonBody.slice(4,-3);
  for(const [target,field,expected] of [
    ['CO.1794829331833954','recipient','CO.1794829331833954'],
    ['+573167468566','to','573167468566']]){
    const payload={to:target,text:'Respuesta verificada',buttons:[{id:'one',title:'8:00 a. m.'}]};
    const body=JSON.parse(new Script(`(${expression})`).runInNewContext({$json:{payload}}));
    assert.equal(body[field],expected);
    assert.equal(body[field==='to'?'recipient':'to'],undefined);
  }
}
const consentButtons=[{id:'consent:yes:token',title:'Autorizo'},{id:'consent:no:token',title:'No Autorizo'}];
const consentPayload={to:'+573000000000',text:'Consentimiento',buttons:consentButtons};
const interactive=JSON.parse(new Script(`(${buttonNode.parameters.jsonBody.slice(4,-3)})`)
  .runInNewContext({$json:{payload:consentPayload}})).interactive;
assert.deepEqual(interactive.action.buttons.map(button=>button.reply),consentButtons);
const buttonEvents=[{json:{id:'a',kind:'whatsapp.assistant.reply',payload:{buttons:[{id:'offer:one',title:'8:00 a. m.'}]}}},
  {json:{id:'b',kind:'whatsapp.assistant.reply',payload:{buttons:[]}}}];
assert.deepEqual((await run(dispatcher,'Button Event Only',buttonEvents)).map(item=>item.json.id),['a']);
assert.deepEqual((await run(dispatcher,'Text Event Only',buttonEvents)).map(item=>item.json.id),['b']);
const events=await run(dispatcher,'Each V2 Event',[{json:{items:[
  {id:'1',kind:'whatsapp.assistant.reply'},
  {id:'2',kind:'calendar.upsert'},
  {id:'3',kind:'mystery.event'}
]}}]);
assert.equal(events.length,3);
assert.deepEqual((await run(dispatcher,'Text Event Only',events)).map(item=>item.json.id),['1']);
assert.deepEqual((await run(dispatcher,'Calendar Event Only',events)).map(item=>item.json.id),['2']);
assert.deepEqual((await run(dispatcher,'Unknown Event Only',events)).map(item=>item.json.id),['3']);
const calendar=await flow('wf-12-google-calendar-sync.json');
for(const name of ['Create Calendar Event','Create Moved Event','Update Calendar Event'])
  assert.equal(calendar.nodes.find(node=>node.name===name)?.parameters.calendar.value,
    '={{ $json.calendarId }}');
const routeNode=calendar.nodes.find(node=>node.name==='Route Calendar Action');
assert.ok(routeNode);
const routeFn=new Script(`(async function($input,$){${routeNode.parameters.jsCode}\n})`).runInNewContext();
for(const [kind,status,previousCalendarId,calendarId,expected] of [
  ['calendar.upsert','confirmed',null,'sede',0],
  ['calendar.upsert','confirmed','sede','sede',1],
  ['calendar.upsert','confirmed','sede','domicilio',2],
  ['calendar.delete','cancelled','sede','sede',3],
  ['calendar.delete','cancelled',null,'sede',4],
  ['calendar.upsert','cancelled',null,'sede',5]
]){
  const routed=await routeFn({all:()=>[{json:{status,previousCalendarId,calendarId}}]},
    name=>({first:()=>({json:{kind}})}));
  assert.equal(routed[0].json.route,expected);
}
for(const [name,count] of [['Switch Calendar Action',6],['Switch Create Outcome',2],
  ['Switch Move Outcome',2],['Switch Move Recovery Outcome',2]]){
  const node=calendar.nodes.find(item=>item.name===name);
  assert.equal(node?.type,'n8n-nodes-base.switch');
  assert.equal(calendar.connections[name]?.main.length,count);
  assert.ok(calendar.connections[name].main.every(output=>output.length===1));
}
assert.equal(calendar.nodes.find(item=>item.name==='Switch Create Outcome')?.parameters.output,
  '={{ $json.error ? 1 : 0 }}');
assert.equal(calendar.connections['Create Recovery Context']?.main[0][0].node,
  'Update Calendar Event');
assert.equal(calendar.connections['Update Moved Event']?.main[0][0].node,
  'Switch Move Recovery Outcome');
const result=await run(calendar,'Calendar Sync Result',[{json:{success:true,externalId:'event-a'}},
  {json:{success:true,obsolete:true}},{json:{success:false,errorCode:'CALENDAR_FAILED'}}]);
assert.equal(result[0].json.externalId,'event-a');
assert.equal(result[1].json.obsolete,true);
assert.equal(result[2].json.success,false);
process.stdout.write('V2 stage-2 workflow behavior passed.\n');
