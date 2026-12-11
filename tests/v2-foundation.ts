import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';

// Run only against a disposable PostgreSQL database populated with 001 and 003.
if (!process.env.DATABASE_URL?.includes('sainsa_v2_test_')) {
  throw new Error('DATABASE_URL must name a disposable sainsa_v2_test_ database');
}
const { db } = await import('../apps/api/src/db.js');
const { v2Routes } = await import('../apps/api/src/routes/v2.js');
const { integrationRoutes } = await import('../apps/api/src/routes/integration.js');
const { v2CommercialRoutes } = await import('../apps/api/src/routes/v2-commercial.js');
const { v2StateRoutes } = await import('../apps/api/src/routes/v2-state.js');
const { v2KnowledgeRoutes } = await import('../apps/api/src/routes/v2-knowledge.js');
const { createSession } = await import('../apps/api/src/security.js');
const app = Fastify();
app.setErrorHandler((error, _request, reply) => {
  reply.code((error as {statusCode?:number}).statusCode ?? 500).send({error:error.message});
});
await app.register(v2Routes, {prefix:'/api'});
await app.register(integrationRoutes, {prefix:'/api'});
await app.register(v2CommercialRoutes, {prefix:'/api'});
await app.register(v2StateRoutes, {prefix:'/api'});
await app.register(v2KnowledgeRoutes, {prefix:'/api'});
const headers = {'x-workflow-secret':process.env.WORKFLOW_SECRET!};
const post = async (path:string, payload:unknown) => app.inject({
  method:'POST',url:`/api/integration/v2${path}`,headers,payload
});

try {
  const phone = '+57300' + String(Math.floor(Math.random()*1e8)).padStart(8,'0');
  const a=randomUUID(),b=randomUUID();
  const ingest=await post('/inbound',{events:[
    {eventType:'status',externalId:randomUUID()},
    {eventType:'message',externalId:a,phone,messageType:'text',body:'Hola'},
    {eventType:'message',externalId:b,phone,messageType:'button',interactiveId:'BOOK_1'}
  ]});
  assert.equal(ingest.statusCode,200,ingest.body);
  const items=ingest.json().items;
  assert.equal(items.length,3);
  assert.equal(items[0].status,'delivery_status_recorded');
  assert.equal(items[1].duplicate,false);
  assert.equal(items[2].duplicate,false);
  assert.equal(items[1].conversationId,items[2].conversationId);
  const statePath=`/api/integration/v2/conversations/${items[1].conversationId}/state`;
  const firstState=await app.inject({method:'GET',url:statePath,headers});
  assert.equal(Number(firstState.json().state.state_version),1);
  const savedState=await app.inject({method:'PATCH',url:statePath,headers,
    payload:{expectedVersion:1,changes:{currentIntent:'quote',conversationStage:'selecting'}}});
  assert.equal(savedState.statusCode,200,savedState.body);
  assert.equal(Number(savedState.json().state.state_version),2);
  const staleState=await app.inject({method:'PATCH',url:statePath,headers,
    payload:{expectedVersion:1,changes:{currentIntent:'booking'}}});
  assert.equal(staleState.statusCode,409);
  await db.query(
    `INSERT INTO messages(conversation_id,external_id,direction,body)
     VALUES($1,$2,'inbound','Mensaje V1 ficticio')`,
    [items[1].conversationId,`legacy-message:${randomUUID()}`]
  );
  const duplicate=await post('/inbound',{events:[
    {eventType:'message',externalId:a,phone,messageType:'text',body:'Hola'}
  ]});
  assert.equal(duplicate.json().items[0].duplicate,true);
  const first=await post('/messages/claim',{limit:10});
  assert.equal(first.statusCode,200,first.body);
  assert.equal(first.json().items.length,1,'only first message in conversation can be claimed');
  assert.equal(first.json().items[0].id,items[1].messageId);
  const secondEarly=await post('/messages/claim',{limit:10});
  assert.equal(secondEarly.json().items.length,0,'second message waits for first');
  const done=await post(`/messages/${items[1].messageId}/complete`,{
    claimToken:first.json().items[0].processing_token,success:true
  });
  assert.equal(done.statusCode,200,done.body);
  const second=await post('/messages/claim',{limit:10});
  assert.equal(second.json().items.length,1);
  assert.equal(second.json().items[0].id,items[2].messageId);
  const wrongToken=await post(`/messages/${items[2].messageId}/complete`,{
    claimToken:randomUUID(),success:true
  });
  assert.equal(wrongToken.statusCode,409);
  await post(`/messages/${items[2].messageId}/complete`,{
    claimToken:second.json().items[0].processing_token,success:true
  });
  const handoff=await post(`/conversations/${items[1].conversationId}/handoff`,{
    requestId:randomUUID(),reason:'requested',correlationId:'test-conversation'
  });
  assert.equal(handoff.statusCode,200,handoff.body);
  assert.equal(handoff.json().mode,'human');
  const pausedState=await app.inject({method:'PATCH',url:statePath,headers,
    payload:{expectedVersion:3,changes:{currentIntent:'booking'}}});
  assert.equal(pausedState.statusCode,409);
  const human=await post('/inbound',{events:[
    {eventType:'message',externalId:randomUUID(),phone,messageType:'image'}
  ]});
  assert.equal(human.json().items[0].processingStatus,'human');
  assert.equal(human.json().items[0].supported,false);

  const eventIds=[randomUUID(),randomUUID()];
  await db.query(
    `INSERT INTO integration_outbox(id,kind,dedupe_key,payload,consumer_version)
     VALUES($1,'calendar.upsert',$2,'{}',2),($3,'unknown.kind',$4,'{}',2)`,
    [eventIds[0],`test:${eventIds[0]}`,eventIds[1],`test:${eventIds[1]}`]
  );
  const legacyId=randomUUID();
  await db.query(
    `INSERT INTO integration_outbox(id,kind,dedupe_key,payload)
     VALUES($1,'calendar.upsert',$2,'{}')`,[legacyId,`legacy-test:${legacyId}`]
  );
  const claimed=await post('/outbox/claim',{limit:10});
  assert.equal(claimed.statusCode,200,claimed.body);
  const batch=claimed.json().items;
  assert.equal(batch.length,3);
  assert.ok(!batch.some((item:{id:string})=>item.id===legacyId),'V1 events must remain isolated');
  const legacyClaim=await app.inject({method:'POST',url:'/api/integration/outbox/claim',
    headers,payload:{}});
  assert.equal(legacyClaim.statusCode,200,legacyClaim.body);
  assert.equal(legacyClaim.json().item.id,legacyId,'V1 must not claim V2 events');
  const calendar=batch.find((item:{id:string})=>item.id===eventIds[0]);
  const unknown=batch.find((item:{id:string})=>item.id===eventIds[1]);
  assert.equal(calendar.supported,true);
  assert.equal(unknown.supported,false);
  const missingExternal=await post(`/outbox/${calendar.id}/complete`,{
    claimToken:calendar.claim_token,success:true
  });
  assert.equal(missingExternal.statusCode,400);
  const calendarDone=await post(`/outbox/${calendar.id}/complete`,{
    claimToken:calendar.claim_token,success:true,externalId:'fake-calendar-event'
  });
  assert.equal(calendarDone.statusCode,200,calendarDone.body);
  const unknownSuccess=await post(`/outbox/${unknown.id}/complete`,{
    claimToken:unknown.claim_token,success:true
  });
  assert.equal(unknownSuccess.statusCode,400);
  const unknownFailed=await post(`/outbox/${unknown.id}/complete`,{
    claimToken:unknown.claim_token,success:false,retryable:true,errorCode:'UNKNOWN_KIND'
  });
  assert.equal(unknownFailed.statusCode,200,unknownFailed.body);
  assert.equal(unknownFailed.json().retryable,false);
  const after=await post('/outbox/claim',{limit:10});
  assert.equal(after.json().items.length,0,'permanent failure must not retry');
  const parallelIds=Array.from({length:12},()=>randomUUID());
  for(const id of parallelIds) await db.query(
    `INSERT INTO integration_outbox(id,kind,dedupe_key,payload,consumer_version)
     VALUES($1,'knowledge.reindex',$2,'{}',2)`,[id,`parallel:${id}`]
  );
  const [parallelA,parallelB]=await Promise.all([
    post('/outbox/claim',{limit:8,kind:'knowledge.reindex'}),
    post('/outbox/claim',{limit:8,kind:'knowledge.reindex'})
  ]);
  const all=[...parallelA.json().items,...parallelB.json().items];
  assert.equal(all.length,12);
  assert.equal(new Set(all.map((item:{id:string})=>item.id)).size,12,
    'parallel consumers must never claim the same event');
  const expired=all[0];
  await db.query(
    "UPDATE integration_outbox SET locked_until=now()-interval '1 second' WHERE id=$1",[expired.id]
  );
  const recovery=await post('/outbox/claim',{limit:1,kind:'knowledge.reindex'});
  assert.equal(recovery.json().items[0].id,expired.id,'expired claim must recover');
  assert.notEqual(recovery.json().items[0].claim_token,expired.claim_token);
  const stale=await post(`/outbox/${expired.id}/complete`,{
    claimToken:expired.claim_token,success:true
  });
  assert.equal(stale.statusCode,409,'stale worker cannot complete a recovered event');
  const incident=await post('/incidents',{
    workflowName:'WF-01',errorCode:'TEST_FAILURE',severity:'low',correlationId:'test-incident',
    patientName:'must not persist'
  });
  assert.equal(incident.statusCode,200,incident.body);
  const saved=await db.query<{detail:unknown}>(
    'SELECT detail FROM v2_technical_incidents WHERE id=$1',[incident.json().id]
  );
  assert.deepEqual(saved.rows[0]!.detail,{});
  const sameIncident=await post('/incidents',{
    workflowName:'WF-01',errorCode:'TEST_FAILURE',severity:'low',
    correlationId:'test-incident'
  });
  assert.equal(sameIncident.statusCode,200);
  assert.equal(sameIncident.json().duplicate,true);
  assert.equal(sameIncident.json().id,incident.json().id);
  const metrics=await app.inject({method:'GET',url:'/api/integration/v2/metrics',headers});
  assert.equal(metrics.statusCode,200,metrics.body);
  assert.ok(Number(metrics.json().outbox.pending)>=0);
  const denied=await app.inject({method:'GET',url:'/api/operations/v2/monitoring'});
  assert.equal(denied.statusCode,401);
  const staff=await db.query<{id:string}>(
    `INSERT INTO staff_users(email,display_name,role,password_hash)
     VALUES($1,'Recepción ficticia','recepcion','test-only') RETURNING id`,
    [`stage1-${randomUUID()}@example.test`]
  );
  const token=await createSession(staff.rows[0]!.id);
  const monitoring=await app.inject({method:'GET',url:'/api/operations/v2/monitoring',
    headers:{authorization:`Bearer ${token}`}});
  assert.equal(monitoring.statusCode,200,monitoring.body);
  assert.ok(Array.isArray(monitoring.json().incidents));
  const admin=await db.query<{id:string}>(
    `INSERT INTO staff_users(email,display_name,role,password_hash)
     VALUES($1,'Administración ficticia','administracion','test-only') RETURNING id`,
    [`admin-${randomUUID()}@example.test`]
  );
  const adminToken=await createSession(admin.rows[0]!.id);
  const location=await db.query<{id:string}>(
    "INSERT INTO locations(name,address) VALUES('Sede ficticia','Prueba') RETURNING id"
  );
  const rule=await db.query<{id:string}>(
    `INSERT INTO availability_rules(kind,location_id,weekday,start_time,end_time)
     VALUES('sede',$1,1,'08:00','12:00') RETURNING id`,[location.rows[0]!.id]
  );
  const appointment=await db.query<{id:string}>(
    `INSERT INTO appointments(contact_id,kind,location_id,rule_id,starts_at,ends_at)
     VALUES($1,'sede',$2,$3,now()+interval '3 days',now()+interval '3 days 30 minutes')
     RETURNING id`,[items[1].contactId,location.rows[0]!.id,rule.rows[0]!.id]
  );
  const appointmentId=appointment.rows[0]!.id;
  const prepare=await post(`/appointments/${appointmentId}/cancel/prepare`,{phone});
  assert.equal(prepare.statusCode,200,prepare.body);
  const {requestId,code}=prepare.json();
  const wrong=await post(`/appointments/${appointmentId}/cancel/confirm`,{
    phone,requestId,code:'000000'
  });
  assert.equal(wrong.statusCode,400);
  const unchanged=await db.query<{status:string}>(
    'SELECT status FROM appointments WHERE id=$1',[appointmentId]
  );
  assert.equal(unchanged.rows[0]!.status,'confirmed');
  const cancelled=await post(`/appointments/${appointmentId}/cancel/confirm`,{
    phone,requestId,code
  });
  assert.equal(cancelled.statusCode,200,cancelled.body);
  const repeated=await post(`/appointments/${appointmentId}/cancel/confirm`,{
    phone,requestId,code
  });
  assert.equal(repeated.statusCode,409);
  const calendarDelete=await db.query<{consumer_version:number}>(
    `SELECT consumer_version FROM integration_outbox
     WHERE kind='calendar.delete' AND payload->>'appointmentId'=$1`,[appointmentId]
  );
  assert.equal(calendarDelete.rows[0]!.consumer_version,2);

  const examNames=['Hemograma','Glucosa','Creatinina'];
  const examIds:string[]=[];
  for(let index=0;index<examNames.length;index++){
    const service=await db.query<{id:string}>(
      `INSERT INTO services(name,category,price_cop,is_test)
       VALUES($1,'clinico',$2,true) RETURNING id`,
      [examNames[index],['12500.25','8000.50','9000.25'][index]]
    );
    examIds.push(service.rows[0]!.id);
    const metadata=await app.inject({method:'PUT',
      url:`/api/v2/content/exams/${service.rows[0]!.id}`,
      headers:{authorization:`Bearer ${adminToken}`},
      payload:{code:`TEST${index}`,homeEligible:true,
        synonyms:index===0?['Cuadro hemático']:[]}});
    assert.equal(metadata.statusCode,200,metadata.body);
  }
  const packageRow=await db.query<{id:string}>(
    `INSERT INTO services(name,category,price_cop,is_test)
     VALUES('Paquete ficticio','clinico',20000.00,true) RETURNING id`
  );
  const packageId=packageRow.rows[0]!.id;
  const packageMetadata=await app.inject({method:'PUT',
    url:`/api/v2/content/packages/${packageId}`,
    headers:{authorization:`Bearer ${adminToken}`},payload:{examIds}});
  assert.equal(packageMetadata.statusCode,200,packageMetadata.body);
  const search=await app.inject({method:'GET',
    url:'/api/integration/v2/catalog/search?q=hemogrrama',headers});
  assert.equal(search.statusCode,200,search.body);
  assert.equal(search.json().items[0].id,examIds[0]);
  const quoted=await post('/quotes',{phone,modality:'sede'});
  assert.equal(quoted.statusCode,200,quoted.body);
  const quoteId=quoted.json().quoteId;
  for(const examId of examIds){
    const added=await post(`/quotes/${quoteId}/items`,{phone,serviceId:examId,action:'add'});
    assert.equal(added.statusCode,200,added.body);
  }
  const summary=await app.inject({method:'GET',
    url:`/api/integration/v2/quotes/${quoteId}?phone=${encodeURIComponent(phone)}`,headers});
  assert.equal(summary.statusCode,200,summary.body);
  assert.equal(summary.json().individualTotalCents,2950100);
  assert.equal(summary.json().packages[0].priceCents,2000000);
  assert.equal(summary.json().packages[0].savingsCents,950100);
  assert.equal(summary.json().totalCents,2950100,
    'package alternative must not be applied without confirmation');
  const removed=await post(`/quotes/${quoteId}/items`,{
    phone,serviceId:examIds[2],action:'remove'
  });
  assert.equal(removed.statusCode,200,removed.body);
  assert.equal(removed.json().items.length,2);
  await db.query("UPDATE v2_quotes SET expires_at=now()-interval '1 second' WHERE id=$1",[quoteId]);
  const expiredQuote=await post(`/quotes/${quoteId}/items`,{
    phone,serviceId:examIds[2],action:'add'
  });
  assert.equal(expiredQuote.statusCode,409);
  const homeQuote=await post('/quotes',{phone,modality:'domicilio'});
  assert.equal(homeQuote.statusCode,200,homeQuote.body);
  assert.equal(homeQuote.json().totalCents,null,'home fee must not be invented');
  const homeId=homeQuote.json().quoteId;
  await post(`/quotes/${homeId}/items`,{phone,serviceId:examIds[0],action:'add'});
  const outOfArea=await post('/coverage/check',{
    quoteId:homeId,phone,municipality:'Ciudad ficticia',
    neighborhood:'Fuera de zona',address:'Calle de prueba 1'
  });
  assert.equal(outOfArea.statusCode,200,outOfArea.body);
  assert.equal(outOfArea.json().covered,false);
  const zone=await app.inject({method:'PUT',url:'/api/v2/content/coverage-zones',
    headers:{authorization:`Bearer ${adminToken}`},
    payload:{municipality:'Ciudad ficticia',neighborhood:'Centro',feeCents:1500000,active:true}});
  assert.equal(zone.statusCode,200,zone.body);
  const catalogMeta=await app.inject({method:'GET',url:'/api/v2/content/catalog-metadata',
    headers:{authorization:`Bearer ${adminToken}`}});
  assert.equal(catalogMeta.statusCode,200,catalogMeta.body);
  assert.ok(catalogMeta.json().zones.some((item:{id:string})=>item.id===zone.json().id));
  const covered=await post('/coverage/check',{
    quoteId:homeId,phone,municipality:'Ciudad ficticia',
    neighborhood:'Centro',address:'Calle de prueba 2'
  });
  assert.equal(covered.statusCode,200,covered.body);
  assert.equal(covered.json().covered,true);
  assert.equal(covered.json().quote.totalCents,2750025);
  await db.query(
    `INSERT INTO knowledge_documents(title,body,status,category,is_test)
     VALUES('Horario de prueba','Atendemos de lunes a viernes.','published','general',true),
       ('Preparación sin aprobar','Ayuno de prueba.','published','preparation',true),
       ('Documento vencido','Información vencida.','published','general',true)`,[]
  );
  await db.query(
    "UPDATE knowledge_documents SET valid_until=current_date-1 WHERE title='Documento vencido'"
  );
  const faq=await post('/knowledge/retrieve',{question:'Horario de prueba'});
  assert.equal(faq.statusCode,200,faq.body);
  assert.equal(faq.json().sources[0].title,'Horario de prueba');
  const clinical=await post('/knowledge/retrieve',{question:'Preparación sin aprobar'});
  assert.equal(clinical.json().needsHandoff,true);
  const outdated=await post('/knowledge/retrieve',{question:'Documento vencido'});
  assert.equal(outdated.json().needsHandoff,true);
  process.stdout.write('V2 foundation integration tests passed.\n');
} finally {
  await app.close();
  await db.end();
}
