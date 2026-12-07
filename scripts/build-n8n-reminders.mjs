import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const id = (name) => {
  const h=createHash('sha256').update('sainsa-reminders:'+name).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
};
const expr = (value) => '={{ '+value+' }}';
const node = (name,type,typeVersion,parameters,x,extra={}) => ({
  id:id(name),name,type,typeVersion,position:[x,0],parameters,...extra
});
const api = (name,path,x,body) => node(name,'n8n-nodes-base.httpRequest',4.2,{
  method:'POST',url:expr("$env.SAINSA_API_BASE.replace(/[/]$/, '') + '"+path+"'"),
  sendHeaders:true,headerParameters:{parameters:[{
    name:'X-Workflow-Secret',value:expr('$env.SAINSA_WORKFLOW_SECRET')
  }]},sendBody:true,specifyBody:'json',jsonBody:expr('JSON.stringify('+body+')'),options:{}
},x);
const code = (name,jsCode,x) => node(name,'n8n-nodes-base.code',2,{jsCode},x);
const items = [
  node('Every Hour','n8n-nodes-base.scheduleTrigger',1.2,
    {rule:{interval:[{field:'hours',hoursInterval:1}]}},-900),
  api('Queue Due Reminders','/api/integration/reminders/enqueue',-680,'({})'),
  code('Approved Reminders Only',
    "const r=$input.first().json; return r.enabled ? [{json:r}] : [];",-460),
  api('Claim Reminder','/api/integration/outbox/claim',-240,
    "({kind:'whatsapp.appointment.reminder'})"),
  code('Reminder Event',
    "const e=$input.first().json.item; return e ? [{json:e}] : [];",-20),
  node('Send Approved Reminder','n8n-nodes-base.whatsApp',1.1,{
    resource:'message',operation:'sendTemplate',
    phoneNumberId:expr('$env.SAINSA_WA_PHONE_ID'),
    recipientPhoneNumber:expr("$('Reminder Event').first().json.payload.to"),
    template:expr('$env.SAINSA_REMINDER_TEMPLATE')
  },200,{credentials:{whatsAppApi:{id:'SELECT_IN_N8N',name:'SAINSA WhatsApp API key'}},
       onError:'continueRegularOutput'}),
  code('Reminder Delivery Result',
    "const r=$input.first().json; const error=r.error; return [{json:{success:!error,externalId:r.messages?.[0]?.id||null,error:error?String(error.message||error).slice(0,400):null}}];",420),
  api('Complete Reminder',
    "/api/integration/outbox/' + $('Reminder Event').first().json.id + '/complete",640,
    '({success:$json.success,externalId:$json.externalId,error:$json.error})')
];
const connections={};
for(let i=0;i<items.length-1;i++) connections[items[i].name]={main:[[{node:items[i+1].name,type:'main',index:0}]]};
const flow={name:'SAINSA | recordatorios aprobados | PILOTO',active:false,
  nodes:items,connections,settings:{executionOrder:'v1',timezone:'America/Bogota',
    saveExecutionProgress:true,saveManualExecutions:true,
    saveDataErrorExecution:'all',saveDataSuccessExecution:'none'},pinData:{},tags:[]};
await writeFile(fileURLToPath(new URL('../workflows/sainsa-reminders.json',import.meta.url)),
  JSON.stringify(flow,null,2)+'\n');
process.stdout.write('Generated inactive reminder workflow.\n');
