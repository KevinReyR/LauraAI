import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';

const base=new URL('../workflows/v2/',import.meta.url);
const id=name=>{const h=createHash('sha256').update(`sainsa-v2-stage2:${name}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
const expr=value=>`={{ ${value} }}`;
const node=(name,type,typeVersion,x,y,parameters={},extra={})=>
  ({id:id(name),name,type,typeVersion,position:[x,y],parameters,...extra});
const code=(name,x,y,jsCode)=>node(name,'n8n-nodes-base.code',2,x,y,{jsCode});
const trigger=(name,x=-800,y=0)=>node(name,'n8n-nodes-base.executeWorkflowTrigger',1,x,y);
const schedule=(name,x=-800,y=0,minutes=1)=>node(name,'n8n-nodes-base.scheduleTrigger',1.2,x,y,
  {rule:{interval:[{field:'minutes',minutesInterval:minutes}]}});
const api=(name,method,path,x,y,body,extra={})=>node(name,'n8n-nodes-base.httpRequest',4.2,x,y,{
  method,url:expr(`$env.SAINSA_API_BASE.replace(/[/]$/,'') + '/api/integration/v2/' + (${path})`),
  sendHeaders:true,headerParameters:{parameters:[{name:'X-Workflow-Secret',value:expr('$env.SAINSA_WORKFLOW_SECRET')}]},
  ...(body===undefined?{}:{sendBody:true,specifyBody:'json',jsonBody:expr(`JSON.stringify(${body})`)}),options:{}},extra);
const openai=(name,path,body,x,y)=>node(name,'n8n-nodes-base.httpRequest',4.2,x,y,{
  method:'POST',url:`https://api.openai.com/v1/${path}`,authentication:'predefinedCredentialType',
  nodeCredentialType:'openAiApi',sendBody:true,specifyBody:'json',
  jsonBody:expr(`JSON.stringify(${body})`),options:{}},
  {credentials:{openAiApi:{id:'SELECT_IN_N8N',name:'OpenAi account'}}});
const wa=(name,parameters,x,y)=>node(name,'n8n-nodes-base.whatsApp',1.1,x,y,{
  resource:'message',phoneNumberId:expr('$env.SAINSA_WA_PHONE_ID'),...parameters},
  {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},onError:'continueRegularOutput'});
const calendar=(name,parameters,x,y)=>node(name,'n8n-nodes-base.googleCalendar',1.3,x,y,{
  resource:'event',calendar:{mode:'id',value:expr('$json.calendarId')},
  ...parameters},{credentials:{googleCalendarOAuth2Api:{id:'SELECT_IN_N8N',name:'Google Calendar account'}},
  onError:'continueRegularOutput'});
const call=(name,key,x,y)=>node(name,'n8n-nodes-base.executeWorkflow',1.2,x,y,{
  source:'database',workflowId:{__rl:true,value:expr(`$env.${key}`),mode:'id'},
  options:{waitForSubWorkflow:true}});
function connections(...names){const result={};for(let i=0;i<names.length-1;i++)
  result[names[i]]={main:[[{node:names[i+1],type:'main',index:0}]]};return result;}
function branch(links,from,to){links[from]??={main:[[]]};links[from].main[0].push({node:to,type:'main',index:0});}
async function save(file,title,nodes,links){await writeFile(new URL(file,base),
  JSON.stringify({name:`SAINSA | ${title} | V2`,active:false,nodes,connections:links,
    settings:{executionOrder:'v1',timezone:'America/Bogota',saveDataSuccessExecution:'none'},
    pinData:{},staticData:null,tags:[]},null,2)+'\n');}
const filter=(name,kind,x,y)=>code(name,x,y,`return $input.all().filter(item=>item.json.kind===${JSON.stringify(kind)});`);
const ack=(name,x,y,eventNode,sourceNode,external)=>api(name,'POST',
  `"outbox/" + $('${eventNode}').item.json.id + '/complete'`,x,y,
  `({claimToken:$('${eventNode}').item.json.claim_token,success:$json.success!==false&&!$json.error,
    obsolete:$json.obsolete===true${external?',externalId:'+external:''},
    errorCode:$json.error||$json.success===false?'EXTERNAL_ERROR':undefined,
    retryable:($json.error||$json.success===false)&&!$('${eventNode}').item.json.kind.startsWith('whatsapp.')})`);

// Gateway invokes WF-02 immediately; its schedule also recovers a missed invocation.
const gatewayUrl=new URL('wf-01-whatsapp-gateway.json',base);
const gateway=JSON.parse(await readFile(gatewayUrl,'utf8'));
if(!gateway.nodes.some(item=>item.name==='Run V2 Orchestrator'))
  gateway.nodes.push(call('Run V2 Orchestrator','SAINSA_V2_WF02_ID',160,0));
gateway.connections['Registered Events']={main:[[{node:'Run V2 Orchestrator',type:'main',index:0}]]};
await writeFile(gatewayUrl,JSON.stringify(gateway,null,2)+'\n');

await save('wf-02-ai-orchestrator.json','AI Orchestrator & Conversation State',[
  trigger('Orchestrator Input',-800,-120),schedule('Orchestrator Recovery',-800,120),
  api('Claim Incoming Messages','POST',"'messages/claim'",-560,0,'({limit:20})'),
  code('Each Incoming Message',-320,0,`return $input.all().flatMap((item,index)=>(item.json.items||[])
    .map(message=>({json:message,pairedItem:{item:index}})));`),
  code('Quick Response Only',-80,-160,`return $input.all().filter(item=>{
    const body=String(item.json.body||'');
    const explicitPrice=/(precio|costo|tarifa|cu[aá]nto cuesta|cu[aá]nto vale|cotiz[a-z]*)/i.test(body);
    const guidedStep=/^(?:sede|en sede|domicilio|a domicilio|[1-5]|s[ií],? confirmo|confirmo)$/i.test(body.trim());
    const safe=/cita|agend|precio|examen|paquete|horario|sede|domicilio|convenio|pago|direcci[oó]n/i.test(body)
      && !/resultado|pdf|hemoglobina|glucemia|positivo|negativo|diagn[oó]stico|medicamento|interpreta|urgencia|emergencia/i.test(body)
      && !/^(hola|buenos dias|buen dia|buenas|saludos|si|sí|enviar|[0-9]{6})[!., ]*$/i.test(body.trim());
    return guidedStep||!safe||explicitPrice;
  });`),
  code('Needs Intent Model',-80,160,`return $input.all().flatMap((item,index)=>{
    const body=String(item.json.body||'');
    const explicitPrice=/(precio|costo|tarifa|cu[aá]nto cuesta|cu[aá]nto vale|cotiz[a-z]*)/i.test(body);
    const guidedStep=/^(?:sede|en sede|domicilio|a domicilio|[1-5]|s[ií],? confirmo|confirmo)$/i.test(body.trim());
    const safe=/cita|agend|precio|examen|paquete|horario|sede|domicilio|convenio|pago|direcci[oó]n/i.test(body)
      && !/resultado|pdf|hemoglobina|glucemia|positivo|negativo|diagn[oó]stico|medicamento|interpreta|urgencia|emergencia/i.test(body)
      && !/^(hola|buenos dias|buen dia|buenas|saludos|si|sí|enviar|[0-9]{6})[!., ]*$/i.test(body.trim());
    return safe&&!explicitPrice&&!guidedStep
      ?[{json:{...item.json,safeBody:body.slice(0,1000)
        .replace(/[0-9]{7,}/g,'[número]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}/g,'[correo]')},pairedItem:{item:index}}]
      :[];
  });`),
  {...api('Load Conversation Topic','GET',"'conversations/' + $json.conversation_id + '/state'",80,160),
    onError:'continueRegularOutput'},
  code('Add Safe Topic to Model Input',120,160,`return $input.all().map((item,index)=>{
    const source=$('Needs Intent Model').all()[index].json;
    const saved=item.json.state?.last_topic;
    const topic=saved&&['catalog','appointment','location','results','faq'].includes(saved.kind)
      ?{kind:saved.kind,label:String(saved.label||'').slice(0,100)}:null;
    return {json:{...source,topic},pairedItem:{item:index}};
  });`),
  api('Quick Reply Transaction','POST',`'messages/' + $json.id + '/respond'`,160,-160,
    '({claimToken:$json.processing_token})'),
  {...openai('Classify V2 Intent','chat/completions',`({model:$env.SAINSA_OPENAI_MODEL||'gpt-4o-mini',temperature:0,
    response_format:{type:'json_object'},messages:[
      {role:'system',content:'Clasifica solicitudes administrativas de SAINSA IPS. Conserva examen, modalidad, fecha y hora mencionados; una solicitud nueva explícita tiene prioridad. Si piden precio y cita, indica ambas intenciones, con la consulta de precio primero. Una duda intermedia sobre resultados no cancela el agendamiento. Responde SOLO JSON con intents, una lista de 1 a 4 valores de: greeting,faq,exam_search,onsite_booking,home_booking,appointment_query,appointment_reschedule,appointment_cancel,results_query,human_handoff,emergency,unknown. No redactes respuesta ni des consejo médico.'},
      {role:'user',content:JSON.stringify({message:$json.safeBody,previousTopic:$json.topic})}]})`,160,160),onError:'continueRegularOutput'},
  code('Validated Intent Hint',400,160,`return $input.all().map((item,index)=>{
    let ai=null;
    try {const parsed=JSON.parse(item.json.choices?.[0]?.message?.content||'');
      const allowed=new Set(['greeting','faq','exam_search','onsite_booking','home_booking',
        'appointment_query','appointment_reschedule','appointment_cancel','results_query',
        'human_handoff','emergency','unknown']);
      if(Array.isArray(parsed.intents)&&parsed.intents.length>=1&&parsed.intents.length<=4&&
        parsed.intents.every(v=>allowed.has(v))) ai={intents:parsed.intents};
    } catch {}
    const source=$('Add Safe Topic to Model Input').all()[index].json;
    return {json:{id:source.id,processing_token:source.processing_token,
      safeBody:source.safeBody,ai},pairedItem:{item:index}};
  });`),
  code('Knowledge Intent Only',640,-80,`return $input.all().filter(item=>item.json.ai?.intents?.includes('faq'));`),
  code('Commercial Intent Only',640,160,`return $input.all().filter(item=>
    !item.json.ai?.intents?.includes('faq')&&item.json.ai?.intents?.includes('exam_search'));`),
  code('On-site Intent Only',640,320,`return $input.all().filter(item=>
    !item.json.ai?.intents?.includes('faq')&&!item.json.ai?.intents?.includes('exam_search')&&
    item.json.ai?.intents?.includes('onsite_booking'));`),
  code('Home Intent Only',640,480,`return $input.all().filter(item=>
    !item.json.ai?.intents?.includes('faq')&&!item.json.ai?.intents?.includes('exam_search')&&
    !item.json.ai?.intents?.includes('onsite_booking')&&
    item.json.ai?.intents?.includes('home_booking'));`),
  code('Management Intent Only',640,640,`return $input.all().filter(item=>
    !item.json.ai?.intents?.some(v=>['faq','exam_search','onsite_booking','home_booking'].includes(v))&&
    item.json.ai?.intents?.some(v=>
      ['appointment_query','appointment_reschedule','appointment_cancel'].includes(v)));`),
  code('Other Intent Only',640,400,`return $input.all().filter(item=>
    !item.json.ai?.intents?.some(v=>['faq','exam_search','onsite_booking','home_booking',
      'appointment_query','appointment_reschedule','appointment_cancel'].includes(v)));`),
  code('Knowledge Workflow Input',860,-80,`return $input.all().map((item,index)=>({json:{question:item.json.safeBody},
    pairedItem:{item:index}}));`),
  code('Commercial Workflow Input',860,160,`return $input.all().map((item,index)=>({json:{action:'search',
    query:item.json.safeBody},pairedItem:{item:index}}));`),
  code('On-site Workflow Input',860,320,`return $input.all().map((item,index)=>({json:{
    action:'message',id:item.json.id,processing_token:item.json.processing_token,
    ai:item.json.ai},pairedItem:{item:index}}));`),
  code('Home Workflow Input',860,480,`return $input.all().map((item,index)=>({json:{
    action:'message',id:item.json.id,processing_token:item.json.processing_token,
    ai:item.json.ai},pairedItem:{item:index}}));`),
  code('Management Workflow Input',860,640,`return $input.all().map((item,index)=>({json:{
    action:'message',id:item.json.id,processing_token:item.json.processing_token,
    ai:item.json.ai},pairedItem:{item:index}}));`),
  {...call('Run Approved Knowledge','SAINSA_V2_WF03_ID',1080,-80),onError:'continueRegularOutput'},
  {...call('Run Official Catalog','SAINSA_V2_WF04_ID',1080,160),onError:'continueRegularOutput'},
  call('Run On-site Booking','SAINSA_V2_WF05_ID',1080,320),
  call('Run Home Booking','SAINSA_V2_WF06_ID',1080,480),
  call('Run Appointment Management','SAINSA_V2_WF07_ID',1080,640),
  code('Knowledge Decision',1300,-80,`return $input.all().map((item,index)=>{
    const source=$('Knowledge Intent Only').item.json;
    return {json:{id:source.id,processing_token:source.processing_token,ai:source.ai,
      context:{knowledgeSourceId:item.json.sources?.[0]?.documentId||null}},pairedItem:{item:index}};
  });`),
  code('Catalog Decision',1300,160,`return $input.all().map((item,index)=>{
    const source=$('Commercial Intent Only').item.json;
    return {json:{id:source.id,processing_token:source.processing_token,ai:source.ai,
      context:{catalogServiceId:item.json.ambiguous?null:item.json.items?.[0]?.id||null,
        catalogAmbiguous:item.json.ambiguous===true,
        catalogNotFound:!item.json.items?.length,
        catalogCandidateIds:item.json.ambiguous?item.json.items?.slice(0,3).map(v=>v.id):[]}},
      pairedItem:{item:index}};
  });`),
  code('Ready for Reply',1520,160,`return $input.all();`),
  api('AI Guided Reply Transaction','POST',`'messages/' + $json.id + '/respond'`,1740,160,
    '({claimToken:$json.processing_token,ai:$json.ai,context:$json.context||null})')
],{...connections('Orchestrator Input','Claim Incoming Messages','Each Incoming Message'),
  ...connections('Quick Response Only','Quick Reply Transaction'),
  ...connections('Needs Intent Model','Load Conversation Topic','Add Safe Topic to Model Input',
    'Classify V2 Intent','Validated Intent Hint'),
  ...connections('Knowledge Intent Only','Knowledge Workflow Input','Run Approved Knowledge','Knowledge Decision','Ready for Reply','AI Guided Reply Transaction'),
  ...connections('Commercial Intent Only','Commercial Workflow Input','Run Official Catalog','Catalog Decision'),
  'Validated Intent Hint':{main:[[{node:'Knowledge Intent Only',type:'main',index:0},
    {node:'Commercial Intent Only',type:'main',index:0},
    {node:'On-site Intent Only',type:'main',index:0},
    {node:'Home Intent Only',type:'main',index:0},
    {node:'Management Intent Only',type:'main',index:0},
    {node:'Other Intent Only',type:'main',index:0}]]},
  'On-site Intent Only':{main:[[{node:'On-site Workflow Input',type:'main',index:0}]]},
  'On-site Workflow Input':{main:[[{node:'Run On-site Booking',type:'main',index:0}]]},
  'Home Intent Only':{main:[[{node:'Home Workflow Input',type:'main',index:0}]]},
  'Home Workflow Input':{main:[[{node:'Run Home Booking',type:'main',index:0}]]},
  'Management Intent Only':{main:[[{node:'Management Workflow Input',type:'main',index:0}]]},
  'Management Workflow Input':{main:[[{node:'Run Appointment Management',type:'main',index:0}]]},
  'Catalog Decision':{main:[[{node:'Ready for Reply',type:'main',index:0}]]},
  'Other Intent Only':{main:[[{node:'Ready for Reply',type:'main',index:0}]]},
  'Each Incoming Message':{main:[[{node:'Quick Response Only',type:'main',index:0},
    {node:'Needs Intent Model',type:'main',index:0}]]},
  'Orchestrator Recovery':{main:[[{node:'Claim Incoming Messages',type:'main',index:0}]]}});

await save('wf-03-faq-knowledge.json','FAQ & Knowledge Retrieval',[
  trigger('Knowledge Input'),
  code('Minimize Question',-560,0,`return $input.all().map(item=>({json:{question:String(item.json.question||'').slice(0,500)
    .replace(/[0-9]{8,}/g,'[número]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}/g,'[correo]')}}));`),
  api('Exact Approved Search','POST',"'knowledge/retrieve'",-320,0,
    '({question:$json.question})'),
  code('Exact Evidence Only',-80,-160,`return $input.all().filter(item=>item.json.confidence>=.75&&item.json.sources?.length);`),
  code('Needs Semantic Search',-80,160,`return $input.all().filter(item=>!(item.json.confidence>=.75&&item.json.sources?.length))
    .map((item,index)=>({json:{question:$('Minimize Question').item.json.question},pairedItem:{item:index}}));`),
  {...openai('Embed Knowledge Question','embeddings',
    `({model:'text-embedding-3-small',input:$json.question})`,160,160),onError:'continueRegularOutput'},
  api('Hybrid Approved Search','POST',"'knowledge/retrieve'",400,160,
    `({question:$('Needs Semantic Search').item.json.question,embedding:$json.data?.[0]?.embedding})`),
  code('Knowledge Result',640,0,`return $input.all();`)
],{...connections('Knowledge Input','Minimize Question','Exact Approved Search'),
  ...connections('Needs Semantic Search','Embed Knowledge Question','Hybrid Approved Search'),
  'Exact Approved Search':{main:[[{node:'Exact Evidence Only',type:'main',index:0},
    {node:'Needs Semantic Search',type:'main',index:0}]]},
  'Exact Evidence Only':{main:[[{node:'Knowledge Result',type:'main',index:0}]]},
  'Hybrid Approved Search':{main:[[{node:'Knowledge Result',type:'main',index:0}]]}});

const commercial=[
  trigger('Commercial Input'),
  code('Commercial Request',-560,0,`return $input.all().map(item=>({json:{...item.json,
    query:String(item.json.query||'').slice(0,150)}}));`),
  code('Search Request Only',-320,-360,`return $input.all().filter(item=>!item.json.action||item.json.action==='search');`),
  ...[['packages','Packages Request Only',-240],['quote_create','Create Quote Only',-120],
    ['quote_get','Get Quote Only',0],['quote_item','Change Quote Item Only',120],
    ['coverage','Coverage Check Only',240]].map(([action,name,y])=>filter(name,action,-320,y)),
  api('Search Catalog','GET',"'catalog/search?q=' + encodeURIComponent($json.query)",-80,-360),
  api('List Approved Packages','GET',"'catalog/packages'",-80,-240),
  api('Create Quote','POST',"'quotes'",-80,-120,
    '({phone:$json.phone,conversationId:$json.conversationId,modality:$json.modality})'),
  api('Get Quote','GET',"'quotes/' + $json.quoteId + '?phone=' + encodeURIComponent($json.phone)",-80,0),
  api('Change Quote Item','POST',"'quotes/' + $json.quoteId + '/items'",-80,120,
    '({phone:$json.phone,serviceId:$json.serviceId,action:$json.itemAction})'),
  api('Check Coverage','POST',"'coverage/check'",-80,240,
    '({phone:$json.phone,quoteId:$json.quoteId,municipality:$json.municipality,neighborhood:$json.neighborhood,address:$json.address})'),
  code('Commercial Result',160,0,`return $input.all();`)];
const commercialLinks=connections('Commercial Input','Commercial Request');
for(const [source,destination] of [['Search Request Only','Search Catalog'],
  ['Packages Request Only','List Approved Packages'],['Create Quote Only','Create Quote'],
  ['Get Quote Only','Get Quote'],['Change Quote Item Only','Change Quote Item'],
  ['Coverage Check Only','Check Coverage']]){
  branch(commercialLinks,'Commercial Request',source);
  branch(commercialLinks,source,destination);
  branch(commercialLinks,destination,'Commercial Result');
}
await save('wf-04-exams-quotes.json','Exams Packages & Quotes',commercial,commercialLinks);

for(const [number,title,kind] of [['05','On-site Appointments','sede'],['06','Home Appointments','domicilio']])
  await save(`wf-${number}-${kind}-appointments.json`,title,[
    trigger('Booking Input'),
    code('Offer Action Only',-720,-120,`return $input.all().filter(item=>item.json.action==='offer');`),
    code('Message Action Only',-720,120,`return $input.all().filter(item=>item.json.action==='message');`),
    api('Generate Official Offers','POST',"'offers'",-520,0,
      `({phone:$json.phone,conversationId:$json.conversationId,kind:'${kind}',
        serviceId:$json.serviceId,appointmentId:$json.appointmentId,date:$json.date,
        locationId:$json.locationId,address:$json.address,coverageZoneId:$json.coverageZoneId})`),
    api('Confirm Booking Message','POST',"'messages/' + $json.id + '/respond'",-520,120,
      '({claimToken:$json.processing_token,ai:$json.ai})')
  ],{'Booking Input':{main:[[{node:'Offer Action Only',type:'main',index:0},
    {node:'Message Action Only',type:'main',index:0}]]},
    ...connections('Offer Action Only','Generate Official Offers'),
    ...connections('Message Action Only','Confirm Booking Message')});

const management=[trigger('Management Input'),
  code('Message Management Only',-560,-480,`return $input.all().filter(item=>item.json.action==='message');`),
  filter('Redeem Only','redeem',-560,-240),
  filter('Cancellation Prepare Only','cancel_prepare',-560,0),
  filter('Cancellation Confirm Only','cancel_confirm',-560,240),
  filter('Change Appointment Only','change',-560,480),
  api('Redeem Official Offer','POST',"'offers/redeem'",-320,-240,
    '({phone:$json.phone,conversationId:$json.conversationId,code:$json.code})'),
  api('Prepare Cancellation','POST',"'appointments/' + $json.appointmentId + '/cancel/prepare'",-320,0,
    '({phone:$json.phone})'),
  api('Confirm Cancellation','POST',"'appointments/' + $json.appointmentId + '/cancel/confirm'",-320,240,
    '({phone:$json.phone,requestId:$json.requestId,code:$json.code})'),
  api('Change Confirmed Appointment','POST',"'appointments/' + $json.appointmentId + '/change'",-320,480,
    '({phone:$json.phone,expectedVersion:$json.expectedVersion,ruleId:$json.ruleId,startsAt:$json.startsAt,address:$json.address,coverageZoneId:$json.coverageZoneId,quoteId:$json.quoteId,confirmedTotalCents:$json.confirmedTotalCents,confirmed:true})'),
  api('Confirm Management Message','POST',"'messages/' + $json.id + '/respond'",-320,-480,
    '({claimToken:$json.processing_token,ai:$json.ai})')];
const managementLinks={};for(const pair of [['Redeem Only','Redeem Official Offer'],
  ['Cancellation Prepare Only','Prepare Cancellation'],['Cancellation Confirm Only','Confirm Cancellation'],
  ['Change Appointment Only','Change Confirmed Appointment']])
  branch(managementLinks,...pair);
for(const name of ['Message Management Only','Redeem Only','Cancellation Prepare Only',
  'Cancellation Confirm Only','Change Appointment Only'])
  branch(managementLinks,'Management Input',name);
branch(managementLinks,'Message Management Only','Confirm Management Message');
await save('wf-07-appointment-management.json','Appointment Management',management,managementLinks);

await save('wf-09-secure-results.json','Secure Laboratory Results',[
  trigger('Results Input'),
  api('Request Validated Notice','POST',"'results/notices/request'",-520,0,
    '({conversationId:$json.conversationId,messageId:$json.messageId})')
],connections('Results Input','Request Validated Notice'));

await save('wf-10-appointment-reminders.json','Appointment Reminders',[
  schedule('Reminder Schedule',-600,0,15),
  api('Queue Approved Reminders','POST',"'reminders/enqueue'",-340,0,'({})')
],connections('Reminder Schedule','Queue Approved Reminders'));

const cal=[trigger('Calendar Input'),
  api('Calendar Context','GET',"'calendar/appointments/' + $json.payload.appointmentId",-560,0),
  code('Route Calendar Action',-480,0,`const kind=$('Calendar Input').first().json.kind;
return $input.all().map((item,index)=>{
  const value=item.json;
  const route=kind==='calendar.upsert'&&value.status==='confirmed'
    ?(!value.previousCalendarId?0:value.previousCalendarId===value.calendarId?1:2)
    :kind==='calendar.delete'&&value.status==='cancelled'
      ?(value.previousCalendarId?3:4):5;
  return {json:{...value,route},pairedItem:{item:index}};
});`),
  node('Switch Calendar Action','n8n-nodes-base.switch',3.3,-400,0,
    {mode:'expression',numberOutputs:6,output:expr('$json.route')}),
  code('Calendar Create Only',-320,-320,`return $input.all().filter(item=>$('Calendar Input').item.json.kind==='calendar.upsert'&&item.json.status==='confirmed'&&!item.json.previousCalendarId);`),
  code('Calendar Update Only',-320,-120,`return $input.all().filter(item=>$('Calendar Input').item.json.kind==='calendar.upsert'&&item.json.status==='confirmed'&&item.json.previousCalendarId===item.json.calendarId);`),
  code('Calendar Move Only',-320,-560,`return $input.all().filter(item=>$('Calendar Input').item.json.kind==='calendar.upsert'&&item.json.status==='confirmed'&&item.json.previousCalendarId&&item.json.previousCalendarId!==item.json.calendarId);`),
  code('Calendar Delete Only',-320,160,`return $input.all().filter(item=>$('Calendar Input').item.json.kind==='calendar.delete'&&item.json.status==='cancelled'&&item.json.previousCalendarId);`),
  code('Calendar Already Deleted',-320,360,`return $input.all().filter(item=>$('Calendar Input').item.json.kind==='calendar.delete'&&item.json.status==='cancelled'&&!item.json.previousCalendarId)
    .map(item=>({json:{success:true,externalId:item.json.eventId}}));`),
  code('Calendar Obsolete Event',-320,520,`return $input.all().filter(item=>
    ($('Calendar Input').item.json.kind==='calendar.delete'&&item.json.status==='confirmed')||
    ($('Calendar Input').item.json.kind==='calendar.upsert'&&item.json.status==='cancelled'))
    .map(item=>({json:{success:true,obsolete:true}}));`),
  calendar('Create Calendar Event',{operation:'create',start:expr('$json.startsAt'),end:expr('$json.endsAt'),
    additionalFields:{id:expr('$json.eventId'),summary:expr('$json.summary'),
      description:expr('$json.description'),location:expr('$json.location')}},-80,-320),
  node('Switch Create Outcome','n8n-nodes-base.switch',3.3,80,-320,
    {mode:'expression',numberOutputs:2,
      output:expr('$json.error ? 1 : 0')}),
  calendar('Create Moved Event',{operation:'create',start:expr('$json.startsAt'),end:expr('$json.endsAt'),
    additionalFields:{id:expr('$json.eventId'),summary:expr('$json.summary'),
      description:expr('$json.description'),location:expr('$json.location')}},-80,-560),
  node('Switch Move Outcome','n8n-nodes-base.switch',3.3,80,-560,
    {mode:'expression',numberOutputs:2,
      output:expr('$json.error ? 1 : 0')}),
  code('Move Recovery Context',160,-700,`return $input.all().filter(item=>item.json.error)
    .map(()=>({json:$('Calendar Context').item.json}));`),
  calendar('Update Moved Event',{operation:'update',eventId:expr('$json.eventId'),
    updateFields:{start:expr('$json.startsAt'),end:expr('$json.endsAt'),
      summary:expr('$json.summary'),description:expr('$json.description'),
      location:expr('$json.location')}},380,-700),
  node('Switch Move Recovery Outcome','n8n-nodes-base.switch',3.3,600,-700,
    {mode:'expression',numberOutputs:2,output:expr('$json.error ? 1 : 0')}),
  code('Moved Event Created Or Exists',160,-560,`return $input.all().filter(item=>!item.json.error)
    .map(()=>({json:$('Calendar Context').item.json}));`),
  code('Move Creation Failed',760,-700,`return $input.all().filter(item=>item.json.error)
    .map(()=>({json:{success:false,error:'CALENDAR_MOVE_CREATE_FAILED'}}));`),
  node('Delete Old Calendar Event','n8n-nodes-base.googleCalendar',1.3,380,-560,{
    resource:'event',calendar:{mode:'id',value:expr("$('Calendar Context').item.json.previousCalendarId")},
    operation:'delete',eventId:expr("$('Calendar Context').item.json.eventId")},
    {credentials:{googleCalendarOAuth2Api:{id:'SELECT_IN_N8N',name:'Google Calendar account'}},
      onError:'continueRegularOutput'}),
  code('Move Result',600,-560,`return $input.all().map(item=>({json:{success:!item.json.error||
    /404|not found/i.test(String(item.json.error?.message||'')),
    externalId:$('Calendar Context').item.json.eventId,error:item.json.error?'CALENDAR_MOVE_DELETE_FAILED':null}}));`),
  code('Create Recovery Context',160,-420,`return $input.all().filter(item=>item.json.error)
    .map(()=>({json:$('Calendar Context').item.json}));`),
  calendar('Update Calendar Event',{operation:'update',eventId:expr('$json.eventId'),
    updateFields:{start:expr('$json.startsAt'),end:expr('$json.endsAt'),
      summary:expr('$json.summary'),description:expr('$json.description'),
      location:expr('$json.location')}},-80,-120),
  node('Delete Calendar Event','n8n-nodes-base.googleCalendar',1.3,-80,160,{
    resource:'event',calendar:{mode:'id',value:expr('$json.previousCalendarId')},
    operation:'delete',eventId:expr('$json.eventId')},
    {credentials:{googleCalendarOAuth2Api:{id:'SELECT_IN_N8N',name:'Google Calendar account'}},
      onError:'continueRegularOutput'}),
  code('Create Result',160,-320,`return $input.all().filter(item=>!item.json.error)
    .map(item=>({json:{success:!item.json.error,
    externalId:item.json.id||$('Calendar Context').item.json.eventId,errorCode:item.json.error?'CALENDAR_FAILED':null}}));`),
  code('Update Result',160,-120,`return $input.all().map(item=>({json:{success:!item.json.error,
    externalId:item.json.id||$('Calendar Context').item.json.eventId,errorCode:item.json.error?'CALENDAR_FAILED':null}}));`),
  code('Delete Result',160,160,`return $input.all().map(item=>({json:{success:!item.json.error||/404|not found/i.test(String(item.json.error?.message||'')),
    externalId:$('Calendar Context').item.json.eventId,errorCode:item.json.error?'CALENDAR_FAILED':null}}));`),
  code('Calendar Sync Result',420,0,`return $input.all().map(item=>({json:{success:item.json.success===true,
    externalId:item.json.externalId||null,obsolete:item.json.obsolete===true,
    error:item.json.success===true?null:'CALENDAR_SYNC_FAILED'}}));`)];
const calLinks=connections('Calendar Input','Calendar Context','Route Calendar Action','Switch Calendar Action');
calLinks['Switch Calendar Action']={main:[
  'Calendar Create Only','Calendar Update Only','Calendar Move Only',
  'Calendar Delete Only','Calendar Already Deleted','Calendar Obsolete Event'
].map(name=>[{node:name,type:'main',index:0}])};
branch(calLinks,'Calendar Move Only','Create Moved Event');
branch(calLinks,'Create Moved Event','Switch Move Outcome');
calLinks['Switch Move Outcome']={main:[
  [{node:'Moved Event Created Or Exists',type:'main',index:0}],
  [{node:'Move Recovery Context',type:'main',index:0}]
]};
branch(calLinks,'Move Recovery Context','Update Moved Event');
branch(calLinks,'Update Moved Event','Switch Move Recovery Outcome');
calLinks['Switch Move Recovery Outcome']={main:[
  [{node:'Moved Event Created Or Exists',type:'main',index:0}],
  [{node:'Move Creation Failed',type:'main',index:0}]
]};
branch(calLinks,'Moved Event Created Or Exists','Delete Old Calendar Event');
branch(calLinks,'Delete Old Calendar Event','Move Result');
branch(calLinks,'Calendar Create Only','Create Calendar Event');branch(calLinks,'Create Calendar Event','Switch Create Outcome');
calLinks['Switch Create Outcome']={main:[
  [{node:'Create Result',type:'main',index:0}],
  [{node:'Create Recovery Context',type:'main',index:0}]
]};
branch(calLinks,'Create Recovery Context','Update Calendar Event');
branch(calLinks,'Calendar Update Only','Update Calendar Event');branch(calLinks,'Update Calendar Event','Update Result');
branch(calLinks,'Calendar Delete Only','Delete Calendar Event');branch(calLinks,'Delete Calendar Event','Delete Result');
for(const name of ['Create Result','Update Result','Move Result','Move Creation Failed','Delete Result','Calendar Already Deleted','Calendar Obsolete Event'])
  branch(calLinks,name,'Calendar Sync Result');
await save('wf-12-google-calendar-sync.json','Google Calendar Sync',cal,calLinks);

await save('wf-13-knowledge-indexer.json','Knowledge RAG Indexer',[
  trigger('Indexer Input'),
  api('Index Source','GET',"'knowledge/' + $json.payload.documentId + '/index-source'",-560,0),
  openai('Embed Approved Chunks','embeddings',
    `({model:'text-embedding-3-small',input:$json.chunks})`,-320,0),
  code('Validate Embeddings',-80,0,`const sources=$('Index Source').all();
return $input.all().map((item,index)=>{
  const source=sources[index]?.json;
  const vectors=item.json.data||[];
  if(!source||vectors.length!==source.chunks.length||
      vectors.some(v=>!Array.isArray(v.embedding)||v.embedding.length!==1536))
    throw Error('EMBEDDING_COUNT_INVALID');
  return {json:{documentId:source.documentId,version:source.version,
    contentHash:source.contentHash,chunks:source.chunks,
    embeddings:vectors.map(v=>v.embedding)},pairedItem:{item:index}};
});`),
  api('Activate Validated Index','POST',"'knowledge/' + $json.documentId + '/index'",160,0,
    '({version:$json.version,contentHash:$json.contentHash,chunks:$json.chunks,embeddings:$json.embeddings})')
],connections('Indexer Input','Index Source','Embed Approved Chunks','Validate Embeddings','Activate Validated Index'));

// One dispatcher claims all V2 event kinds. Branches operate on item-linked batches.
const dispatcher=[schedule('V2 Dispatcher Schedule',-900,0),
  api('Claim V2 Batch','POST',"'outbox/claim'",-680,0,'({limit:20})'),
  code('Each V2 Event',-460,0,`return $input.all().flatMap((item,index)=>(item.json.items||[])
    .map(event=>({json:event,pairedItem:{item:index}})));`),
  api('Authorize V2 Event','POST',"'outbox/' + $json.id + '/authorize'",-240,0,
    '({claimToken:$json.claim_token})'),
  code('Authorized V2 Event',-20,-100,`return $input.all().flatMap((item,index)=>
    item.json.authorized?[{json:$('Each V2 Event').all()[index].json,pairedItem:{item:index}}]:[]);`),
  code('Obsolete V2 Event',-20,100,`return $input.all().flatMap((item,index)=>
    item.json.authorized?[]:[{json:$('Each V2 Event').all()[index].json,pairedItem:{item:index}}]);`),
  api('Complete Obsolete Event','POST',"'outbox/' + $json.id + '/complete'",200,100,
    '({claimToken:$json.claim_token,success:true,obsolete:true})'),
  code('Text Event Only',-220,-480,`return $input.all().filter(item=>[
    'whatsapp.text','whatsapp.assistant.reply','whatsapp.appointment.confirmation',
    'whatsapp.appointment.rescheduled',
    'whatsapp.appointment.cancelled'].includes(item.json.kind)&&
    !(item.json.kind==='whatsapp.assistant.reply'&&item.json.payload?.buttons?.length));`),
  code('Button Event Only',-220,-600,`return $input.all().filter(item=>
    item.json.kind==='whatsapp.assistant.reply'&&
    Array.isArray(item.json.payload?.buttons)&&
    item.json.payload.buttons.length>=1&&item.json.payload.buttons.length<=3);`),
  code('Reminder Event Only',-220,-360,`return $input.all().filter(item=>item.json.kind==='whatsapp.appointment.reminder');`),
  code('Notice Event Only',-220,-240,`return $input.all().filter(item=>item.json.kind==='whatsapp.result.notice');`),
  code('Document Event Only',-220,0,`return $input.all().filter(item=>item.json.kind==='whatsapp.document');`),
  code('Calendar Event Only',-220,240,`return $input.all().filter(item=>item.json.kind.startsWith('calendar.'));`),
  code('Index Event Only',-220,480,`return $input.all().filter(item=>item.json.kind==='knowledge.reindex');`),
  code('Staff Event Only',-220,720,`return $input.all().filter(item=>['staff.notification','conversation.handoff'].includes(item.json.kind));`),
  code('Unknown Event Only',-220,920,`const known=new Set(['whatsapp.text','whatsapp.assistant.reply',
    'whatsapp.appointment.confirmation','whatsapp.appointment.reminder',
    'whatsapp.appointment.rescheduled','whatsapp.appointment.cancelled',
    'whatsapp.result.notice','whatsapp.document','calendar.upsert','calendar.delete',
    'knowledge.reindex','staff.notification','conversation.handoff']);
    return $input.all().filter(item=>!known.has(item.json.kind));`),
  node('Send V2 Text','n8n-nodes-base.httpRequest',4.2,20,-480,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/messages'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,specifyBody:'json',
    jsonBody:expr(`JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',
      ...($json.payload.to.includes('.')?{recipient:$json.payload.to}:
        {to:$json.payload.to.startsWith('+')?$json.payload.to.slice(1):$json.payload.to}),
      type:'text',text:{body:$json.payload.text ||
        'Tu cita con SAINSA IPS ha sido actualizada. Consulta este chat para más información.'} })`),
    options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  node('Send V2 Hour Buttons','n8n-nodes-base.httpRequest',4.2,20,-600,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/messages'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,specifyBody:'json',
    jsonBody:expr(`JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',
      ...($json.payload.to.includes('.')?{recipient:$json.payload.to}:
        {to:$json.payload.to.startsWith('+')?$json.payload.to.slice(1):$json.payload.to}),
      type:'interactive',interactive:{type:'button',
      body:{text:$json.payload.text},action:{buttons:$json.payload.buttons.map(button=>({
        type:'reply',reply:{id:button.id,title:button.title} } ))} } })`),options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  node('Send Approved Reminder Template','n8n-nodes-base.httpRequest',4.2,20,-360,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/messages'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,specifyBody:'json',jsonBody:expr(`JSON.stringify({messaging_product:'whatsapp',
      recipient_type:'individual',...($json.payload.to.includes('.')?{recipient:$json.payload.to}:
        {to:$json.payload.to.startsWith('+')?$json.payload.to.slice(1):$json.payload.to}),
      type:'template',template:{name:$env.SAINSA_APPOINTMENT_REMINDER_TEMPLATE.split('|')[0],
        language:{code:$env.SAINSA_APPOINTMENT_REMINDER_TEMPLATE.split('|')[1]},
        components:[{type:'body',parameters:[$json.payload.date,$json.payload.time,
          $json.payload.modality].map(text=>({type:'text',text}))}]} })`),options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  node('Send V2 Result Notice','n8n-nodes-base.httpRequest',4.2,20,-240,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/messages'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,specifyBody:'json',jsonBody:expr(`JSON.stringify({messaging_product:'whatsapp',
      recipient_type:'individual',...($json.payload.to.includes('.')?{recipient:$json.payload.to}:
        {to:$json.payload.to.startsWith('+')?$json.payload.to.slice(1):$json.payload.to}),
      type:'template',template:{name:$env.SAINSA_RESULT_TEMPLATE.split('|')[0],
        language:{code:$env.SAINSA_RESULT_TEMPLATE.split('|')[1]} } })`),options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  api('Download V2 PDF','GET',"'files/' + $json.payload.fileId + '?eventId=' + $json.id + '&claimToken=' + $json.claim_token",20,0,
    undefined,{onError:'continueRegularOutput'}),
  node('Upload V2 Protected PDF','n8n-nodes-base.httpRequest',4.2,260,0,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/media'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,contentType:'multipart-form-data',bodyParameters:{parameters:[
      {name:'messaging_product',value:'whatsapp'},
      {name:'file',parameterType:'formBinaryData',inputDataFieldName:'data'}]},options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  node('Send V2 Protected PDF','n8n-nodes-base.httpRequest',4.2,500,0,{
    method:'POST',url:expr("'https://graph.facebook.com/v24.0/' + $env.SAINSA_WA_PHONE_ID + '/messages'"),
    authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
    sendBody:true,specifyBody:'json',jsonBody:expr(`JSON.stringify({messaging_product:'whatsapp',
      recipient_type:'individual',
      ...($('Document Event Only').item.json.payload.to.includes('.')?
        {recipient:$('Document Event Only').item.json.payload.to}:
        {to:$('Document Event Only').item.json.payload.to.replace(/^\\+/, '')}),
      type:'document',document:{id:$json.id} })`),options:{}},
    {credentials:{whatsAppApi:{id:'S9LY8NpylUyaqcPm',name:'WhatsApp account'}},
      onError:'continueRegularOutput'}),
  call('Run Calendar Sync','SAINSA_V2_WF12_ID',20,240),
  call('Run Knowledge Indexer','SAINSA_V2_WF13_ID',20,480),
  code('Staff Inbox Recorded',20,720,`return $input.all().map(item=>({json:{success:true}}));`),
  ack('Complete Text Event',260,-480,'Text Event Only','Send V2 Text',"$json.messages?.[0]?.id"),
  ack('Complete Button Event',260,-600,'Button Event Only','Send V2 Hour Buttons',"$json.messages?.[0]?.id"),
  ack('Complete Reminder Event',260,-360,'Reminder Event Only','Send Approved Reminder Template',"$json.messages?.[0]?.id"),
  ack('Complete Notice Event',260,-240,'Notice Event Only','Send V2 Result Notice',"$json.messages?.[0]?.id"),
  ack('Complete Document Event',740,0,'Document Event Only','Send V2 Protected PDF',"$json.messages?.[0]?.id"),
  ack('Complete Calendar Event',260,240,'Calendar Event Only','Run Calendar Sync',"$json.externalId"),
  ack('Complete Index Event',260,480,'Index Event Only','Run Knowledge Indexer','undefined'),
  ack('Complete Staff Event',260,720,'Staff Event Only','Staff Inbox Recorded','undefined')];
dispatcher.push(api('Fail Unknown Event','POST',
  "'outbox/' + $json.id + '/complete'",20,920,
  "({claimToken:$json.claim_token,success:false,errorCode:'UNKNOWN_EVENT',retryable:false})"));
dispatcher.find(item=>item.name==='Download V2 PDF').parameters.options=
  {response:{response:{responseFormat:'file',outputPropertyName:'data'}}};
const dispatchLinks=connections('V2 Dispatcher Schedule','Claim V2 Batch','Each V2 Event','Authorize V2 Event');
branch(dispatchLinks,'Authorize V2 Event','Authorized V2 Event');
branch(dispatchLinks,'Authorize V2 Event','Obsolete V2 Event');
branch(dispatchLinks,'Obsolete V2 Event','Complete Obsolete Event');
for(const name of ['Text Event Only','Button Event Only','Reminder Event Only','Notice Event Only','Document Event Only','Calendar Event Only',
  'Index Event Only','Staff Event Only','Unknown Event Only']) branch(dispatchLinks,'Authorized V2 Event',name);
for(const names of [['Text Event Only','Send V2 Text','Complete Text Event'],
  ['Button Event Only','Send V2 Hour Buttons','Complete Button Event'],
  ['Reminder Event Only','Send Approved Reminder Template','Complete Reminder Event'],
  ['Notice Event Only','Send V2 Result Notice','Complete Notice Event'],
  ['Document Event Only','Download V2 PDF','Upload V2 Protected PDF','Send V2 Protected PDF','Complete Document Event'],
  ['Calendar Event Only','Run Calendar Sync','Complete Calendar Event'],
  ['Index Event Only','Run Knowledge Indexer','Complete Index Event'],
  ['Staff Event Only','Staff Inbox Recorded','Complete Staff Event'],
  ['Unknown Event Only','Fail Unknown Event']])
  Object.assign(dispatchLinks,connections(...names));
await save('wf-11-outbox-dispatcher.json','Outbox Event Dispatcher',dispatcher,dispatchLinks);
process.stdout.write('Generated 14 inactive V2 workflow definitions.\n');
