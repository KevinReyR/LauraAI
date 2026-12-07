import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root=join(dirname(fileURLToPath(import.meta.url)),'..','workflows');
const files=['sainsa-whatsapp-inbound.json','sainsa-outbox-worker.json','sainsa-reminders.json'];
for(const file of files){
  const workflow=JSON.parse(await readFile(join(root,file),'utf8'));
  assert.equal(workflow.active,false,`${file} must be inactive before import`);
  const names=new Set();
  for(const node of workflow.nodes){
    assert.ok(!names.has(node.name),`duplicate node: ${node.name}`);
    names.add(node.name);
    assert.match(node.id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    if(node.type==='n8n-nodes-base.code') new Script('(async function(){'+node.parameters.jsCode+'\n})',{filename:node.name});
    function inspect(value){
      if(typeof value==='string' && value.startsWith('={{ ')){
        assert.ok(value.endsWith(' }}'),`unclosed expression in ${node.name}`);
        new Script('('+value.slice(4,-3)+')',{filename:node.name});
      } else if(Array.isArray(value)) value.forEach(inspect);
      else if(value && typeof value==='object') Object.values(value).forEach(inspect);
    }
    inspect(node.parameters);
  }
  for(const [source,outputs] of Object.entries(workflow.connections)){
    assert.ok(names.has(source),`unknown source: ${source}`);
    for(const targets of outputs.main||[]) for(const target of targets||[])
      assert.ok(names.has(target.node),`unknown destination: ${target.node}`);
  }
  assert.ok(!JSON.stringify(workflow).includes('replace-with-a-long-random-secret'));
  process.stdout.write(`${file}: ${workflow.nodes.length} nodes, structure and expressions valid.\n`);
}
