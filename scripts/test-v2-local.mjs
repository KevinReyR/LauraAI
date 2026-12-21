import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import pg from 'pg';

const adminUrl=process.env.SAINSA_TEST_ADMIN_DATABASE_URL||
  'postgresql://postgres@localhost/postgres';
const admin=new pg.Client({connectionString:adminUrl});
await admin.connect();
const migrations=['001_core.sql','003_v2_foundation.sql','004_v2_commercial.sql',
  '005_v2_knowledge.sql','006_v2_delivery.sql','007_v2_home_operations.sql',
  '008_v2_appointment_reminders.sql','009_v2_legacy_catalog.sql',
  '010_v2_conversation_memory.sql','011_v2_initial_catalog.sql',
  '012_v2_guided_booking.sql','013_v2_dashboard.sql','014_whatsapp_user_ids.sql','015_maps.sql','016_consent.sql','017_schedules.sql'];
const cli=fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs',import.meta.url));
try {
  for(const test of ['v2-foundation.ts','v2-stage2.ts']){
    const name=`sainsa_v2_test_${randomBytes(4).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${name}`);
    try {
      const testUrl=new URL(adminUrl);
      testUrl.pathname=`/${name}`;
      const db=new pg.Client({connectionString:testUrl.toString()});
      await db.connect();
      try {
        for(const migration of migrations)
          await db.query(await readFile(new URL(`../db/${migration}`,import.meta.url),'utf8'));
      } finally {await db.end();}
      const result=spawnSync(process.execPath,[cli,fileURLToPath(new URL(`../tests/${test}`,
        import.meta.url))],{stdio:'inherit',env:{...process.env,DATABASE_URL:testUrl.toString(),
        REDIS_URL:process.env.REDIS_URL||'redis://localhost:6379',
        WEB_ORIGIN:'http://localhost:5173',WORKFLOW_SECRET:'local-test-secret',
        SAINSA_V2_RESULTS_ENABLED:'false',SAINSA_V2_REMINDERS_ENABLED:'false'}});
      if(result.status!==0) throw new Error(`${test} failed with exit ${result.status}`);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  }
} finally {await admin.end();}
