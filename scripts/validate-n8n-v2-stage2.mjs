import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Script} from 'node:vm';

const files=(await readdir(new URL('../workflows/v2/',import.meta.url))).filter(name=>name.endsWith('.json'));
assert.equal(files.length,14,'all 14 V2 workflows must exist');
const numbers=files.map(name=>Number(name.slice(3,5))).sort((a,b)=>a-b);
assert.deepEqual(numbers,Array.from({length:14},(_,i)=>i+1));
for(const file of files){
  const flow=JSON.parse(await readFile(new URL(`../workflows/v2/${file}`,import.meta.url),'utf8'));
  assert.equal(flow.active,false,`${file} must be inactive`);
  const names=new Set();
  for(const item of flow.nodes){
    assert.ok(!names.has(item.name),`duplicate node ${item.name}`);names.add(item.name);
    if(item.type==='n8n-nodes-base.code')
      new Script(`(async function(){${item.parameters.jsCode}\n})`,{filename:item.name});
    for(const value of [item.parameters.url,item.parameters.jsonBody,item.parameters.workflowId?.value])
      if(typeof value==='string'&&value.startsWith('={{ ')){
        assert.ok(value.endsWith(' }}'),`unclosed expression in ${item.name}`);
        assert.ok(!value.slice(4,-3).includes('}}'),
          `nested expression terminator in ${item.name}`);
        new Script(`(${value.slice(4,-3)})`,{filename:item.name});
      }
    if(item.type==='n8n-nodes-base.whatsApp')
      assert.equal(item.credentials?.whatsAppApi?.name,'WhatsApp account');
    if(item.type==='n8n-nodes-base.googleCalendar')
      assert.equal(item.credentials?.googleCalendarOAuth2Api?.name,'Google Calendar account');
    if(item.parameters.authentication==='predefinedCredentialType'){
      const credential=item.parameters.nodeCredentialType;
      assert.equal(item.credentials?.[credential]?.name,
        credential==='whatsAppApi'?'WhatsApp account':'OpenAi account');
    }
  }
  for(const [source,outputs] of Object.entries(flow.connections)){
    assert.ok(names.has(source),`unknown source ${source}`);
    for(const targets of outputs.main||[]) for(const target of targets||[])
      assert.ok(names.has(target.node),`unknown destination ${target.node}`);
  }
  assert.ok(!JSON.stringify(flow).includes('PILOTO SAINSA'));
}
process.stdout.write('All 14 inactive V2 workflows passed structural validation.\n');
