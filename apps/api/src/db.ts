import pg from 'pg';
import { Redis } from 'ioredis';
import { config } from './config.js';

export const db = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 12,
  ssl: false
});

export const redis = new Redis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1
});

export async function audit(
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  detail: Record<string, unknown> = {}
): Promise<void> {
  await db.query(
    'INSERT INTO audit_log (actor_id, action, entity_type, entity_id, detail) VALUES ($1,$2,$3,$4,$5)',
    [actorId, action, entityType, entityId, JSON.stringify(detail)]
  );
}

