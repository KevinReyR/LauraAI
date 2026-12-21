import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { hashPassword } from './security.js';

const schemaPath = fileURLToPath(new URL('../../../db/001_core.sql', import.meta.url));
const schema = await readFile(schemaPath, 'utf8');
await db.query(schema);
const v2Path = fileURLToPath(new URL('../../../db/003_v2_foundation.sql', import.meta.url));
await db.query(await readFile(v2Path, 'utf8'));
const commercialPath = fileURLToPath(new URL('../../../db/004_v2_commercial.sql', import.meta.url));
await db.query(await readFile(commercialPath, 'utf8'));
const knowledgePath = fileURLToPath(new URL('../../../db/005_v2_knowledge.sql', import.meta.url));
await db.query(await readFile(knowledgePath, 'utf8'));
const deliveryPath = fileURLToPath(new URL('../../../db/006_v2_delivery.sql', import.meta.url));
await db.query(await readFile(deliveryPath, 'utf8'));
const homeOperationsPath = fileURLToPath(new URL('../../../db/007_v2_home_operations.sql', import.meta.url));
await db.query(await readFile(homeOperationsPath, 'utf8'));
const remindersPath = fileURLToPath(new URL('../../../db/008_v2_appointment_reminders.sql', import.meta.url));
await db.query(await readFile(remindersPath, 'utf8'));
const legacyCatalogPath = fileURLToPath(new URL('../../../db/009_v2_legacy_catalog.sql', import.meta.url));
await db.query(await readFile(legacyCatalogPath, 'utf8'));
const memoryPath = fileURLToPath(new URL('../../../db/010_v2_conversation_memory.sql', import.meta.url));
await db.query(await readFile(memoryPath, 'utf8'));
const initialCatalogPath = fileURLToPath(new URL('../../../db/011_v2_initial_catalog.sql', import.meta.url));
await db.query(await readFile(initialCatalogPath, 'utf8'));
const guidedBookingPath = fileURLToPath(new URL('../../../db/012_v2_guided_booking.sql', import.meta.url));
await db.query(await readFile(guidedBookingPath, 'utf8'));
const dashboardPath = fileURLToPath(new URL('../../../db/013_v2_dashboard.sql', import.meta.url));
await db.query(await readFile(dashboardPath, 'utf8'));
const whatsappIdsPath = fileURLToPath(new URL('../../../db/014_whatsapp_user_ids.sql', import.meta.url));
await db.query(await readFile(whatsappIdsPath, 'utf8'));
await db.query(await readFile(new URL('../../../db/015_maps.sql',import.meta.url),'utf8'));
await db.query(await readFile(new URL('../../../db/016_consent.sql',import.meta.url),'utf8'));
await db.query(await readFile(new URL('../../../db/017_schedules.sql',import.meta.url),'utf8'));

const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
if (email && password) {
  const existing = await db.query('SELECT id FROM staff_users WHERE email=$1', [email]);
  if (!existing.rowCount) {
    await db.query(
      'INSERT INTO staff_users (email,display_name,role,password_hash) VALUES ($1,$2,$3,$4)',
      [email, 'Administración SAINSA', 'administracion', await hashPassword(password)]
    );
    process.stdout.write('Initial administrator created.\n');
  }
}
process.stdout.write('Core schema ready. Run db/002_pgvector.sql after checking the extension on the VPS.\n');
await db.end();
process.exit(0);

