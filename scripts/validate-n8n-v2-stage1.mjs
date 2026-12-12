import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const files=['wf-01-whatsapp-gateway.json','wf-08-human-handoff.json',
  'wf-11-outbox-dispatcher.json','wf-14-error-observability.json'];
for(const file of files){
  const workflow=JSON.parse(await readFile(new URL(`../workflows/v2/${file}`,import.meta.url),'utf8'));
  assert.equal(workflow.active,false,`${file} must be inactive`);
  const names=new Set();
  for(const node of workflow.nodes){
    assert.ok(!names.has(node.name),`duplicate node: ${node.name}`);
    names.add(node.name);
    assert.match(node.id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    if(node.type==='n8n-nodes-base.whatsAppTrigger')
      assert.match(node.webhookId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
        'WhatsApp trigger requires a stable webhookId for Meta verification');
    if(node.type==='n8n-nodes-base.code')
      new Script('(async function(){'+node.parameters.jsCode+'\n})',{filename:node.name});
    for(const value of [node.parameters.url,node.parameters.jsonBody]){
      if(typeof value==='string'&&value.startsWith('={{ ')){
        assert.ok(value.endsWith(' }}'),`unclosed expression in ${node.name}`);
        new Script('('+value.slice(4,-3)+')',{filename:node.name});
      }
    }
  }
  for(const [source,outputs] of Object.entries(workflow.connections)){
    assert.ok(names.has(source),`unknown source: ${source}`);
    for(const targets of outputs.main||[]) for(const target of targets||[])
      assert.ok(names.has(target.node),`unknown destination: ${target.node}`);
  }
  assert.ok(!JSON.stringify(workflow).match(/Bearer [A-Za-z0-9._-]{20,}/));
  process.stdout.write(`${file}: ${workflow.nodes.length} nodes valid.\n`);
}
