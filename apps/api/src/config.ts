import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  databaseUrl: required('DATABASE_URL'),
  redisUrl: required('REDIS_URL'),
  webOrigin: required('WEB_ORIGIN'),
  dataDir: resolve(process.env.DATA_DIR || './.data/results'),
  workflowSecret: required('WORKFLOW_SECRET'),
  remindersEnabled: process.env.SAINSA_REMINDERS_ENABLED === 'true',
  production: process.env.NODE_ENV === 'production'
};

