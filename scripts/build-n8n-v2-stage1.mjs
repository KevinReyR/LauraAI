import { createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir=fileURLToPath(new URL('../workflows/v2/',import.meta.url));
await mkdir(dir,{recursive:true});
function id(name){
  const h=createHash('sha256').update(`sainsa-v2-stage1:${name}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}
const node=(name,type,version,position,parameters={},extra={})=>({
  id:id(name),name,type,typeVersion:version,position,parameters,...extra
});
const code=(name,position,jsCode)=>node(name,'n8n-nodes-base.code',2,position,{jsCode});
const http=(name,position,path,body)=>node(name,'n8n-nodes-base.httpRequest',4.2,position,{
  method:'POST',
  url:`={{ $env.SAINSA_API_BASE.replace(/[/]$/, '') + '/api/integration/v2/${path}' }}`,
  sendHeaders:true,
  headerParameters:{parameters:[{name:'X-Workflow-Secret',value:'={{ $env.SAINSA_WORKFLOW_SECRET }}'}]},
  sendBody:true,specifyBody:'json',jsonBody:body,options:{}
});
const httpGet=(name,position,path)=>node(name,'n8n-nodes-base.httpRequest',4.2,position,{
  method:'GET',url:`={{ $env.SAINSA_API_BASE.replace(/[/]$/, '') + '/api/integration/v2/${path}' }}`,
  sendHeaders:true,
  headerParameters:{parameters:[{name:'X-Workflow-Secret',value:'={{ $env.SAINSA_WORKFLOW_SECRET }}'}]},
  options:{}
});
const link=(...names)=>Object.fromEntries(names.slice(0,-1).map((name,i)=>[
  name,{main:[[{node:names[i+1],type:'main',index:0}]]}
]));
async function save(filename,name,nodes,connections){
  const workflow={name,active:false,nodes,connections,settings:{executionOrder:'v1'},
    pinData:{},staticData:null,tags:[]};
  await writeFile(new URL(`../workflows/v2/${filename}`,import.meta.url),
    JSON.stringify(workflow,null,2)+'\n');
}

await save('wf-01-whatsapp-gateway.json','SAINSA | WhatsApp Gateway | V2',[
  node('V2 WhatsApp Trigger','n8n-nodes-base.whatsAppTrigger',1,[-800,0],{
    updates:['messages'],options:{messageStatusUpdates:['sent','delivered','read','failed']}
  },{webhookId:id('V2 WhatsApp Trigger Webhook'),
    credentials:{whatsAppTriggerApi:{id:'SELECT_IN_N8N',name:'WhatsApp OAuth account 2'}}}),
  code('Normalize Individual Events',[-560,0],`
const output=[];
for(const item of $input.all()) {
  const value=item.json;
  for(const status of value.statuses||[]) {
    if(!status.id||!status.status) continue;
    output.push({json:{events:[{eventType:'status',externalId:status.id,
      status:status.status}]}});
  }
  for(const message of value.messages||[]) {
    const phone=message.from ? '+'+String(message.from).replace(/\\D/g,'') : null;
    const userId=message.from_user_id||null;
    if(!message.id||(!phone&&!userId)) continue;
    const interactive=message.interactive||{};
    const messageType=message.type==='interactive'
      ? (interactive.type==='button_reply'?'button':interactive.type==='list_reply'?'list':'flow_response')
      : message.type==='button'?'button':message.type||'unsupported';
    const body=message.type==='location'&&message.location?'Ubicación compartida':message.text?.body||message.button?.text||
      interactive.button_reply?.title||interactive.list_reply?.title||'';
    const interactiveId=interactive.button_reply?.id||interactive.list_reply?.id||'';
    output.push({json:{events:[{eventType:'message',externalId:message.id,
      phone,userId,messageType,body,interactiveId,
      point:message.type==='location'?[message.location?.longitude,message.location?.latitude]:undefined,
      name:value.contacts?.find(c=>c.wa_id===message.from||c.user_id===userId)?.profile?.name||'Contacto WhatsApp'}]}});
  }
}
return output;`),
  http('Persist and Deduplicate',[-320,0],'inbound','={{ JSON.stringify($json) }}'),
  code('Registered Events',[-80,0],`
const out=[];
  for(const item of $input.all()) for(const event of item.json.items||[])
  out.push({json:event});
return out;`)
],link('V2 WhatsApp Trigger','Normalize Individual Events','Persist and Deduplicate','Registered Events'));

await save('wf-08-human-handoff.json','SAINSA | Human Handoff | V2',[
  node('V2 Handoff Input','n8n-nodes-base.executeWorkflowTrigger',1,[-500,0]),
  code('Validate Handoff Contract',[-280,0],`
return $input.all().map(item=>{
  const v=item.json;
  if(!v.requestId||!v.conversationId||!v.reason) throw new Error('HANDOFF_CONTRACT_INVALID');
  return {json:{requestId:v.requestId,conversationId:v.conversationId,
    reason:v.reason,correlationId:v.correlationId||null}};
});`),
  http('Set Human Mode and Notify',[-50,0],
    "conversations/' + $json.conversationId + '/handoff",
    '={{ JSON.stringify({requestId:$json.requestId,reason:$json.reason,correlationId:$json.correlationId}) }}')
],link('V2 Handoff Input','Validate Handoff Contract','Set Human Mode and Notify'));

await save('wf-11-outbox-dispatcher.json','SAINSA | Outbox Event Dispatcher | V2',[
  node('V2 Dispatcher Schedule','n8n-nodes-base.scheduleTrigger',1.2,[-660,0],{
    rule:{interval:[{field:'minutes',minutesInterval:1}]}
  }),
  http('Claim Staff Handoff Batch',[-440,0],'outbox/claim',
    '={{ JSON.stringify({limit:20,kind:"staff.notification"}) }}'),
  code('Each Claimed Staff Event',[-220,0],`
const out=[];
for(const item of $input.all()) for(const event of item.json.items||[])
  out.push({json:event});
return out;`),
  http('Acknowledge Staff Inbox', [20,0],
    "outbox/' + $json.id + '/complete",
    '={{ JSON.stringify({claimToken:$json.claim_token,success:true}) }}')
],link('V2 Dispatcher Schedule','Claim Staff Handoff Batch','Each Claimed Staff Event','Acknowledge Staff Inbox'));

await save('wf-14-error-observability.json','SAINSA | Error Handler & Observability | V2',[
  node('V2 Error Trigger','n8n-nodes-base.errorTrigger',1,[-500,0]),
  node('V2 Metrics Schedule','n8n-nodes-base.scheduleTrigger',1.2,[-500,260],{
    rule:{interval:[{field:'minutes',minutesInterval:15}]}
  }),
  code('Minimize Technical Error',[-260,0],`
return $input.all().map(item=>{
  const v=item.json;
  const workflowName=String(v.workflow?.name||'unknown').slice(0,100);
  const errorCode=String(v.execution?.error?.name||'N8N_EXECUTION_ERROR')
    .replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,80)||'N8N_EXECUTION_ERROR';
  return {json:{workflowName,errorCode,severity:'high',
    correlationId:String(v.execution?.id||'').slice(0,100)}};
});`),
  http('Register Sanitized Incident',[-20,0],'incidents','={{ JSON.stringify($json) }}'),
  httpGet('Read V2 Metrics',[-260,260],'metrics'),
  code('Evaluate Queue Health',[-20,260],`
return $input.all().map(item=>{
  const metrics=item.json;
  const pending=Number(metrics.outbox?.pending||0);
  const oldest=Number(metrics.outbox?.oldest_pending_seconds||0);
  const failed=Number(metrics.outbox?.failed||0);
  return {json:{pending,failed,oldestPendingSeconds:oldest,
    degraded:failed>0||oldest>900}};
});`),
  code('Degradation Incident Only',[210,260],`
const out=[];
for(const item of $input.all()) {
  if(!item.json.degraded) continue;
  out.push({json:{workflowName:'WF-14 Metrics',errorCode:'QUEUE_DEGRADED',
    severity:'high',correlationId:new Date().toISOString().slice(0,13)}});
}
return out;`),
  http('Register Queue Degradation',[440,260],'incidents','={{ JSON.stringify($json) }}')
],{...link('V2 Error Trigger','Minimize Technical Error','Register Sanitized Incident'),
  ...link('V2 Metrics Schedule','Read V2 Metrics','Evaluate Queue Health',
    'Degradation Incident Only','Register Queue Degradation')});

process.stdout.write('Generated four inactive V2 stage-1 workflows.\n');
