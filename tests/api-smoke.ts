import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify from 'fastify';
import { db } from '../apps/api/src/db.js';
import { config } from '../apps/api/src/config.js';
import { bookAppointment, findAvailability } from '../apps/api/src/routes/appointments.js';
import { integrationRoutes } from '../apps/api/src/routes/integration.js';
import { resultRoutes } from '../apps/api/src/routes/results.js';
import { ApiError, createSession } from '../apps/api/src/security.js';

const suffix = randomUUID().replaceAll('-', '').slice(0, 9);
const phone = `+57300${suffix.replace(/[a-f]/g, '1')}`.slice(0, 13);
const contact = await db.query<{id:string}>(
  'INSERT INTO contacts (full_name,phone_e164) VALUES ($1,$2) RETURNING id',
  [`Paciente de prueba ${suffix}`, phone]
);
const location = await db.query<{id:string}>(
  'INSERT INTO locations (name,address) VALUES ($1,$2) RETURNING id',
  [`Sede de prueba ${suffix}`, 'Dirección ficticia']
);

const future = new Date(Date.now() + 3 * 24 * 60 * 60_000);
const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit'
}).formatToParts(future);
const piece = (type:string)=>parts.find(p=>p.type===type)!.value;
const day = `${piece('year')}-${piece('month')}-${piece('day')}`;
const slot = `${day}T10:00:00-05:00`;
const weekday = new Date(slot).getUTCDay();
const rule = await db.query<{id:string}>(
  `INSERT INTO availability_rules (kind,location_id,weekday,start_time,end_time,slot_minutes,capacity)
   VALUES ('sede',$1,$2,'10:00','11:00',30,1) RETURNING id`,
  [location.rows[0]!.id, weekday]
);

const booking = {
  contactId:contact.rows[0]!.id, ruleId:rule.rows[0]!.id, startsAt:slot
};
const before = await findAvailability({kind:'sede',date:day,locationId:location.rows[0]!.id});
assert.ok(before.items.some(item=>item.rule_id===rule.rows[0]!.id && new Date(item.starts_at).toISOString()===new Date(slot).toISOString()));
const attempts = await Promise.allSettled([
  bookAppointment(booking,null),bookAppointment(booking,null)
]);
assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1,'only one booking can occupy the slot');
assert.equal(attempts.filter(x=>x.status==='rejected' && x.reason instanceof ApiError && x.reason.statusCode===409).length,1);
const after = await findAvailability({kind:'sede',date:day,locationId:location.rows[0]!.id});
assert.ok(!after.items.some(item=>item.rule_id===rule.rows[0]!.id && new Date(item.starts_at).toISOString()===new Date(slot).toISOString()));
const separate = await findAvailability({kind:'domicilio',date:day});
assert.ok(!separate.items.some(item=>item.rule_id===rule.rows[0]!.id),'home visits have separate rules');

async function testToken(role:'administracion'|'auxiliar') {
  const user = await db.query<{id:string}>(
    'INSERT INTO staff_users (email,display_name,role,password_hash) VALUES ($1,$2,$3,$4) RETURNING id',
    [`${role}-${suffix}@example.test`, role, role, 'test-only']
  );
  return createSession(user.rows[0]!.id);
}
const adminToken = await testToken('administracion');
const auxToken = await testToken('auxiliar');
const app = Fastify();
app.setErrorHandler((error,_,reply)=>reply.code((error as ApiError).statusCode||500).send({error:error.message}));
await app.register(resultRoutes,{prefix:'/api'});
await app.register(integrationRoutes,{prefix:'/api'});
const path = `/api/results/files?contactId=${contact.rows[0]!.id}`;
const admin = await app.inject({method:'GET',url:path,headers:{authorization:`Bearer ${adminToken}`}});
const aux = await app.inject({method:'GET',url:path,headers:{authorization:`Bearer ${auxToken}`}});
assert.equal(admin.statusCode,403,'administration cannot open the result module');
assert.equal(aux.statusCode,200,'auxiliaries can open the result module');
await db.query("UPDATE contacts SET email=$2,identity_verified_at=now(),consent_form_date=current_date,consent_verified_at=now() WHERE id=$1",[contact.rows[0]!.id,`${suffix}@example.test`]);
await db.query('INSERT INTO conversations (contact_id) VALUES ($1)',[contact.rows[0]!.id]);
const fileId = randomUUID();
const storageKey = `${fileId}.pdf`;
await mkdir(config.dataDir,{recursive:true});
await writeFile(join(config.dataDir,storageKey),Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(128)]));
const file = await db.query<{id:string}>(
  "INSERT INTO result_files (id,contact_id,original_name,storage_key,sha256,bytes,uploaded_by) VALUES ($1,$2,'test.pdf',$3,$4,137,$5) RETURNING id",
  [fileId,contact.rows[0]!.id,storageKey,'0'.repeat(64), (await db.query<{id:string}>("SELECT id FROM staff_users WHERE role='auxiliar' ORDER BY created_at DESC LIMIT 1")).rows[0]!.id]
);
const notice = await db.query<{id:string}>(
  "INSERT INTO result_notices (contact_id,state,created_by,notified_at,requested_at) VALUES ($1,'requested',$2,now(),now()) RETURNING id",
  [contact.rows[0]!.id,(await db.query<{id:string}>("SELECT id FROM staff_users WHERE role='auxiliar' ORDER BY created_at DESC LIMIT 1")).rows[0]!.id]
);
await db.query('INSERT INTO result_notice_files (notice_id,file_id) VALUES ($1,$2)',[notice.rows[0]!.id,file.rows[0]!.id]);
const event = await db.query<{id:string}>(
  "INSERT INTO integration_outbox (kind,dedupe_key,payload,status) VALUES ('whatsapp.document',$1,$2,'processing') RETURNING id",
  [`test-document:${fileId}`,JSON.stringify({noticeId:notice.rows[0]!.id,fileId,to:phone})]
);
const workflowHeaders={'x-workflow-secret':config.workflowSecret};
const offered=await app.inject({method:'POST',url:'/api/integration/offers',headers:workflowHeaders,
  payload:{phone,kind:'sede',date:day,locationId:location.rows[0]!.id}});
assert.equal(offered.statusCode,200);
const firstOffer=offered.json().items[0];
assert.ok(/^\d{6}$/.test(firstOffer.code),'available slots have six-digit codes');
const redeemed=await app.inject({method:'POST',url:'/api/integration/offers/redeem',headers:workflowHeaders,
  payload:{phone,code:firstOffer.code}});
assert.equal(redeemed.statusCode,200,'a WhatsApp code books the slot');
const redeemedAgain=await app.inject({method:'POST',url:'/api/integration/offers/redeem',headers:workflowHeaders,
  payload:{phone,code:firstOffer.code}});
assert.equal(redeemedAgain.json().id,redeemed.json().id,'retries keep the same appointment');
const denied = await app.inject({method:'GET',url:`/api/integration/files/${fileId}?eventId=${randomUUID()}`,headers:workflowHeaders});
assert.equal(denied.statusCode,404,'unrelated outbox events cannot read a PDF');
const allowed = await app.inject({method:'GET',url:`/api/integration/files/${fileId}?eventId=${event.rows[0]!.id}`,headers:workflowHeaders});
assert.equal(allowed.statusCode,200,'only the claimed delivery event can read its PDF');
await db.query("UPDATE conversations SET mode='human' WHERE contact_id=$1",[contact.rows[0]!.id]);
const paused = await app.inject({method:'GET',url:`/api/integration/files/${fileId}?eventId=${event.rows[0]!.id}`,headers:workflowHeaders});
assert.equal(paused.statusCode,404,'human takeover pauses PDF delivery');
await db.query("UPDATE conversations SET mode='bot' WHERE contact_id=$1",[contact.rows[0]!.id]);
const delivery=await app.inject({
  method:'POST',url:`/api/integration/outbox/${event.rows[0]!.id}/complete`,
  headers:workflowHeaders,payload:{success:true,externalId:`meta-test-${suffix}`}
});
assert.equal(delivery.statusCode,200,'a delivered PDF updates the outbox');
const history=await db.query<{count:string}>(
  "SELECT count(*)::text AS count FROM messages WHERE external_id=$1",
  [`result-document:${notice.rows[0]!.id}:${fileId}`]
);
assert.equal(Number(history.rows[0]!.count),1,'the protected PDF delivery appears in conversation history');
const secondFileId=randomUUID();
await db.query(
  "INSERT INTO result_files (id,contact_id,original_name,storage_key,sha256,bytes,uploaded_by) VALUES ($1,$2,'test-2.pdf',$3,$4,137,$5)",
  [secondFileId,contact.rows[0]!.id,`${secondFileId}.pdf`,'0'.repeat(64),(await db.query<{id:string}>("SELECT id FROM staff_users WHERE role='auxiliar' ORDER BY created_at DESC LIMIT 1")).rows[0]!.id]
);
const secondNotice=await db.query<{id:string}>(
  "INSERT INTO result_notices (contact_id,state,created_by,notified_at) VALUES ($1,'notified',$2,now()) RETURNING id",
  [contact.rows[0]!.id,(await db.query<{id:string}>("SELECT id FROM staff_users WHERE role='auxiliar' ORDER BY created_at DESC LIMIT 1")).rows[0]!.id]
);
await db.query('INSERT INTO result_notice_files (notice_id,file_id) VALUES ($1,$2),($1,$3)',[secondNotice.rows[0]!.id,fileId,secondFileId]);
const inbound={externalId:`test-inbound:${suffix}`,phone,body:'Sí',name:'Paciente de prueba'};
const firstReply=await app.inject({method:'POST',url:'/api/integration/inbound',headers:workflowHeaders,payload:inbound});
assert.equal(firstReply.statusCode,200);
assert.equal(firstReply.json().resultNoticeId,secondNotice.rows[0]!.id);
const sentCount=await db.query<{count:string}>(
  "SELECT count(*)::text AS count FROM integration_outbox WHERE kind='whatsapp.document' AND payload->>'noticeId'=$1",
  [secondNotice.rows[0]!.id]
);
assert.equal(Number(sentCount.rows[0]!.count),2,'a reply queues every PDF from the notice');
const duplicateReply=await app.inject({method:'POST',url:'/api/integration/inbound',headers:workflowHeaders,payload:inbound});
assert.equal(duplicateReply.json().duplicate,true);
const reminderAt=new Date(Date.now()+24*60*60_000);
const reminderAppointment=await db.query<{id:string}>(
  `INSERT INTO appointments (contact_id,kind,location_id,rule_id,starts_at,ends_at)
   VALUES ($1,'sede',$2,$3,$4,$5) RETURNING id`,
  [contact.rows[0]!.id,location.rows[0]!.id,rule.rows[0]!.id,
    reminderAt.toISOString(),new Date(reminderAt.getTime()+30*60_000).toISOString()]
);
const previousReminderSetting=config.remindersEnabled;
config.remindersEnabled=false;
const disabledReminder=await app.inject({method:'POST',url:'/api/integration/reminders/enqueue',headers:workflowHeaders,payload:{}});
assert.equal(disabledReminder.json().queued,0,'reminders stay disabled before content approval');
config.remindersEnabled=true;
const queuedReminder=await app.inject({method:'POST',url:'/api/integration/reminders/enqueue',headers:workflowHeaders,payload:{}});
assert.equal(queuedReminder.json().queued,1,'an approved reminder is queued once');
const duplicateReminder=await app.inject({method:'POST',url:'/api/integration/reminders/enqueue',headers:workflowHeaders,payload:{}});
assert.equal(duplicateReminder.json().queued,0,'hourly scans do not queue duplicate reminders');
const claimedReminder=await app.inject({method:'POST',url:'/api/integration/outbox/claim',headers:workflowHeaders,
  payload:{kind:'whatsapp.appointment.reminder'}});
assert.equal(claimedReminder.json().item.payload.appointmentId,reminderAppointment.rows[0]!.id);
const completeReminder=await app.inject({method:'POST',
  url:`/api/integration/outbox/${claimedReminder.json().item.id}/complete`,headers:workflowHeaders,
  payload:{success:true,externalId:`meta-reminder-${suffix}`}});
assert.equal(completeReminder.statusCode,200);
const reminderHistory=await db.query<{count:string}>(
  "SELECT count(*)::text AS count FROM messages WHERE external_id LIKE $1",
  [`appointment-reminder:${reminderAppointment.rows[0]!.id}:%`]
);
assert.equal(Number(reminderHistory.rows[0]!.count),1,'sent reminder appears in conversation history');
config.remindersEnabled=previousReminderSetting;
await unlink(join(config.dataDir,storageKey));
await app.close();
await db.end();
process.stdout.write('Smoke tests passed: schedules, capacity, PDF roles, scoped delivery, human pause, result files and unique reminders.\n');

