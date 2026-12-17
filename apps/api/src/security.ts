import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyRequest } from 'fastify';
import { db, redis } from './db.js';
import { config } from './config.js';

const scrypt = promisify(scryptCallback);
export type Role = 'administracion' | 'recepcion' | 'gerencia' | 'auxiliar';
export type Staff = { id: string; email: string; display_name: string; role: Role };

export class ApiError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12) throw new Error('Password must have at least 12 characters');
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64) as Buffer;
  return `scrypt:${salt}:${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, salt, saved] = stored.split(':');
  if (algorithm !== 'scrypt' || !salt || !saved) return false;
  const actual = await scrypt(password, salt, 64) as Buffer;
  const expected = Buffer.from(saved, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    "INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '12 hours')",
    [sha256(token), userId]
  );
  return token;
}

export async function requireStaff(request: FastifyRequest, roles?: Role[]): Promise<Staff> {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new ApiError(401, 'Se requiere iniciar sesión');
  const result = await db.query<Staff>(
    `SELECT u.id,u.email,u.display_name,u.role FROM sessions s
     JOIN staff_users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true`,
    [sha256(token)]
  );
  const staff = result.rows[0];
  if (!staff) throw new ApiError(401, 'Sesión vencida o inválida');
  if (roles && !roles.includes(staff.role)) throw new ApiError(403, 'No tienes permiso para esta acción');
  return staff;
}

export function requireWorkflow(request: FastifyRequest): void {
  const provided = request.headers['x-workflow-secret'];
  if (typeof provided !== 'string') throw new ApiError(401, 'Se requiere clave de integración');
  const actual = Buffer.from(provided);
  const expected = Buffer.from(config.workflowSecret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new ApiError(401, 'Clave de integración inválida');
  }
}

export async function checkLoginRate(ip: string): Promise<void> {
  const key = `sainsa:login:${sha256(ip)}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 900);
  if (count > 10) throw new ApiError(429, 'Demasiados intentos; inténtalo más tarde');
}

export function text(value: unknown, max = 1000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new ApiError(400, 'Texto requerido o demasiado largo');
  }
  return value.trim();
}

export function phone(value: unknown): string {
  if (typeof value !== 'string' || !/^\+[1-9]\d{7,14}$/.test(value)) {
    throw new ApiError(400, 'El celular debe tener formato internacional, por ejemplo +573001234567');
  }
  return value;
}

export function whatsappRecipient(value: unknown): string {
  if (typeof value === 'string' && /^[A-Z]{2}\.[A-Za-z0-9._-]{1,128}$/.test(value)) return value;
  return phone(value);
}

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new ApiError(400, 'Identificador inválido');
  }
  return value;
}

