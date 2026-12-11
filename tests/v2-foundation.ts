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
const { createSession } = await import('../apps/api/src/security.js');
const app = Fastify();
app.setErrorHandler((error, _request, reply) => {
  reply.code((error as {statusCode?:number}).statusCode ?? 500).send({error:error.message});
});
await app.register(v2Routes, {prefix:'/api'});
await app.register(integrationRoutes, {prefix:'/api'});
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
  assert.equal(items[0].status,'ignored_delivery_status');
  assert.equal(items[1].duplicate,false);
  assert.equal(items[2].duplicate,false);
  assert.equal(items[1].conversationId,items[2].conversationId);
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
  process.stdout.write('V2 foundation integration tests passed.\n');
} finally {
  await app.close();
  await db.end();
}
