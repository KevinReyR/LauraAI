import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';

async function flow(name){return JSON.parse(await readFile(new URL(`../workflows/v2/${name}`,
  import.meta.url),'utf8'));}
async function run(workflow,name,items){
  const item=workflow.nodes.find(node=>node.name===name);
  assert.ok(item,`Missing node ${name}`);
  const fn=new Script(`(async function($input){${item.parameters.jsCode}\n})`).runInNewContext();
  return fn({all:()=>items});
}
const orchestrator=await flow('wf-02-ai-orchestrator.json');
const messages=[{json:{id:'a',body:'Hola'}},{json:{id:'b',body:'Necesito cita de hemograma patient@test.invalid'}},
  {json:{id:'c',body:'Quiero mis resultados'}}];
const quick=await run(orchestrator,'Quick Response Only',messages);
const model=await run(orchestrator,'Needs Intent Model',messages);
assert.deepEqual(quick.map(item=>item.json.id),['a','c']);
assert.deepEqual(model.map(item=>item.json.id),['b']);
assert.ok(!model[0].json.safeBody.includes('patient@test.invalid'));
const dispatcher=await flow('wf-11-outbox-dispatcher.json');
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
const result=await run(calendar,'Calendar Sync Result',[{json:{success:true,externalId:'event-a'}},
  {json:{success:true,obsolete:true}},{json:{success:false,errorCode:'CALENDAR_FAILED'}}]);
assert.equal(result[0].json.externalId,'event-a');
assert.equal(result[1].json.obsolete,true);
assert.equal(result[2].json.success,false);
process.stdout.write('V2 stage-2 workflow behavior passed.\n');
