/**
 * Integration tests for Audit_Log queries (Requirements 24.3, 24.6).
 * Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { signAccessToken } from '../auth/tokens.js';
import type { Db } from '../db.js';
import { InMemoryRateLimiter } from '../rate-limit.js';

const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SCHEMA = `pf_${randomBytes(6).toString('hex')}`;
const SECRET = 'test-secret-test-secret-test-secret-123';

async function reachable(): Promise<boolean> {
  if (!DATABASE_URL) return false;
  const c = new pg.Client({ connectionString: DATABASE_URL });
  try {
    await c.connect();
    await c.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const describeDb = (await reachable()) ? describe : describe.skip;

describeDb('admin audit log', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>['app'];
  let n = 0;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);
    for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) {
      await admin.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    }
    await admin.end();
    pool = new pg.Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    app = buildApp({
      db: pool as unknown as Db,
      nodeEnv: 'test',
      logSink: () => undefined,
      rateLimiter: new InMemoryRateLimiter(),
      auth: { db: pool as unknown as Db, jwtSecret: SECRET },
    }).app;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const c = new pg.Client({ connectionString: DATABASE_URL });
    await c.connect();
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await c.end();
  });

  async function actor(role: string, balance = 0) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_enabled)
       VALUES ($1, $2, $3, 'active', 'HASH', true) RETURNING id`,
      [`al${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    const token = await signAccessToken(SECRET, { userId: rows[0]!.id, scope: 'admin' });
    return { id: rows[0]!.id, headers: { authorization: `Bearer ${token}` } };
  }
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers });
  const seed = async (adminId: string, action: string, target: string, at: string) =>
    pool.query(
      `INSERT INTO audit_entries (admin_id, action_type, target_type, created_at) VALUES ($1, $2, $3, $4)`,
      [adminId, action, target, at],
    );
  it('Super_Admin sees all entries newest first with filters and pagination (24.3)', async () => {
    const sa = await actor('super_admin');
    const a1 = await actor('admin');
    const a2 = await actor('admin');
    await seed(a1.id, 'zz_one', 'user', '2030-01-01T00:00:00Z');
    await seed(a1.id, 'zz_two', 'reward', '2030-01-02T00:00:00Z');
    await seed(a2.id, 'zz_one', 'user', '2030-01-03T00:00:00Z');
    const all = (await get('/admin/audit-log?pageSize=100', sa.headers)).json();
    const times = all.items.map((i: { createdAt: string }) => i.createdAt);
    expect(times).toEqual([...times].sort().reverse());
    const byAction = (await get('/admin/audit-log?actionType=zz_one', sa.headers)).json();
    expect(byAction.total).toBe(2);
    expect(byAction.items.map((i: { adminId: string }) => i.adminId)).toEqual([a2.id, a1.id]);
    expect((await get(`/admin/audit-log?adminId=${a1.id}`, sa.headers)).json().total).toBe(2);
    expect((await get('/admin/audit-log?targetType=reward', sa.headers)).json().total).toBe(1);
    const range = (await get('/admin/audit-log?from=2030-01-02T00:00:00Z&to=2030-01-02T23:59:59Z', sa.headers)).json();
    expect(range.items.map((i: { actionType: string }) => i.actionType)).toEqual(['zz_two']);
    const p = (await get('/admin/audit-log?actionType=zz_one&page=2&pageSize=1', sa.headers)).json();
    expect(p).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    expect(p.items).toHaveLength(1);
    expect((await get('/admin/audit-log?pageSize=101', sa.headers)).statusCode).toBe(400);
  });
  it('Admin sees only their own entries, even when filtering by another admin (24.6)', async () => {
    const a1 = await actor('admin');
    const a2 = await actor('admin');
    await seed(a1.id, 'own_action', 'user', '2031-01-01T00:00:00Z');
    await seed(a2.id, 'own_action', 'user', '2031-01-02T00:00:00Z');
    const mine = (await get('/admin/audit-log?actionType=own_action', a1.headers)).json();
    expect(mine.total).toBe(1);
    expect(mine.items[0].adminId).toBe(a1.id);
    const other = (await get(`/admin/audit-log?adminId=${a2.id}`, a1.headers)).json();
    expect(other.total).toBe(0);
    const all = (await get('/admin/audit-log?pageSize=100', a1.headers)).json();
    expect(all.items.every((i: { adminId: string }) => i.adminId === a1.id)).toBe(true);
  });
  it('denies Support and ordinary users (24.3)', async () => {
    for (const role of ['support', 'user']) {
      const a = await actor(role);
      expect((await get('/admin/audit-log', a.headers)).statusCode).toBe(403);
    }
  });
});
