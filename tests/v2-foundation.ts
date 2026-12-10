import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';

// Run only against a disposable PostgreSQL database populated with 001 and 003.
if (!process.env.DATABASE_URL?.includes('sainsa_v2_test_')) {
  throw new Error('DATABASE_URL must name a disposable sainsa_v2_test_ database');
}
const { db } = await import('../apps/api/src/db.js');
const { v2Routes } = await import('../apps/api/src/routes/v2.js');
const app = Fastify();
app.setErrorHandler((error, _request, reply) => {
  reply.code((error as {statusCode?:number}).statusCode ?? 500).send({error:error.message});
});
await app.register(v2Routes, {prefix:'/api'});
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
    `INSERT INTO integration_outbox(id,kind,dedupe_key,payload)
     VALUES($1,'calendar.upsert',$2,'{}'),($3,'unknown.kind',$4,'{}')`,
    [eventIds[0],`test:${eventIds[0]}`,eventIds[1],`test:${eventIds[1]}`]
  );
  const claimed=await post('/outbox/claim',{limit:10});
  assert.equal(claimed.statusCode,200,claimed.body);
  const batch=claimed.json().items;
  assert.equal(batch.length,3);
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
  const incident=await post('/incidents',{
    workflowName:'WF-01',errorCode:'TEST_FAILURE',severity:'low',
    patientName:'must not persist'
  });
  assert.equal(incident.statusCode,200,incident.body);
  const saved=await db.query<{detail:unknown}>(
    'SELECT detail FROM v2_technical_incidents WHERE id=$1',[incident.json().id]
  );
  assert.deepEqual(saved.rows[0]!.detail,{});
  process.stdout.write('V2 foundation integration tests passed.\n');
} finally {
  await app.close();
  await db.end();
}
