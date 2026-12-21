import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

async function workflow(file){
  return JSON.parse(await readFile(new URL(`../workflows/v2/${file}`,import.meta.url),'utf8'));
}
async function run(node,items){
  const fn=new Script(`(async function($input){${node.parameters.jsCode}\n})`).runInNewContext();
  return fn({all:()=>items});
}
const gateway=await workflow('wf-01-whatsapp-gateway.json');
const normalize=gateway.nodes.find(n=>n.name==='Normalize Individual Events');
const input=[{json:{contacts:[{wa_id:'573001234567',profile:{name:'Paciente ficticio'}}],
  messages:[
    {id:'wa-1',from:'573001234567',type:'text',text:{body:'Hola'}},
    {id:'wa-2',from:'573001234567',type:'interactive',interactive:{
      type:'button_reply',button_reply:{id:'BOOK',title:'Reservar'}}},
    {id:'wa-3',from:'573001234567',type:'image'}
  ]}}];
const pinned=await run(normalize,[{json:{messages:[{id:'geo',type:'location',from_user_id:'CO.12345678',location:{longitude:-73.5,latitude:7.5}}]}}]);
assert.equal(JSON.stringify(pinned[0].json.events[0].point),'[-73.5,7.5]');
const normalized=await run(normalize,input);
assert.equal(normalized.length,3,'each WhatsApp message must become one item');
assert.equal(normalized[0].json.events[0].body,'Hola');
assert.equal(normalized[1].json.events[0].interactiveId,'BOOK');
assert.equal(normalized[1].json.events[0].messageType,'button');
const consentEvent=await run(normalize,[{json:{messages:[{id:'wa-4',from:'573001234567',type:'interactive',
  interactive:{type:'button_reply',button_reply:{id:'consent:yes:token',title:'Autorizo'}}}]}}]);
assert.equal(consentEvent[0].json.events[0].interactiveId,'consent:yes:token');
assert.equal(normalized[2].json.events[0].messageType,'image');
const usernameNormalized=await run(normalize,[{json:{
  contacts:[{user_id:'CO.1794829331833954',profile:{name:'Paciente'}}],
  messages:[{id:'wa-username',from_user_id:'CO.1794829331833954',
    type:'text',text:{body:'Hola'}}]
}}]);
assert.equal(usernameNormalized.length,1);
assert.equal(usernameNormalized[0].json.events[0].phone,null);
assert.equal(usernameNormalized[0].json.events[0].userId,'CO.1794829331833954');
assert.ok(!normalize.parameters.jsCode.includes('.first()'));
const recorded=await run(gateway.nodes.find(n=>n.name==='Registered Events'),[
  {json:{items:[{externalId:'wa-1'},{externalId:'wa-2'}]}}
]);
assert.equal(recorded.length,2);

const errors=await workflow('wf-14-error-observability.json');
const minimized=await run(errors.nodes.find(n=>n.name==='Minimize Technical Error'),[
  {json:{workflow:{name:'WF-01'},execution:{id:'123',error:{
    name:'HttpError',message:'patient document and secret'
  }}}}
]);
assert.equal(minimized[0].json.errorCode,'HttpError');
assert.ok(!JSON.stringify(minimized).includes('patient document'));
assert.ok(!JSON.stringify(minimized).includes('secret'));
const health=await run(errors.nodes.find(n=>n.name==='Evaluate Queue Health'),[
  {json:{outbox:{pending:'3',failed:'1',oldest_pending_seconds:1000}}}
]);
assert.equal(health[0].json.degraded,true);
const degradation=await run(errors.nodes.find(n=>n.name==='Degradation Incident Only'),health);
assert.equal(degradation.length,1);
assert.equal(degradation[0].json.errorCode,'QUEUE_DEGRADED');

const dispatcher=await workflow('wf-11-outbox-dispatcher.json');
const claimed=await run(dispatcher.nodes.find(n=>n.name==='Each Claimed Staff Event'),[
  {json:{items:[{id:'event-a'},{id:'event-b'}]}}
]);
assert.equal(claimed.length,2);
assert.match(dispatcher.nodes.find(n=>n.name==='Claim Staff Handoff Batch').parameters.jsonBody,
  /staff\.notification/);
process.stdout.write('V2 stage-1 workflow behavior passed.\n');
