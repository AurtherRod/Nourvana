/**
 * Integration tests for overview metrics and trends (Requirements 23.1-23.3).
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

describeDb('admin overview metrics', () => {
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
      [`ov${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    const token = await signAccessToken(SECRET, { userId: rows[0]!.id, scope: 'admin' });
    return { id: rows[0]!.id, headers: { authorization: `Bearer ${token}` } };
  }
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers });
  it('returns overview metrics to Support and higher, and denies users (23.1, 23.2)', async () => {
    const sup = await actor('support');
    const u = await actor('user');
    const u2 = await actor('user');
    const rec = async (uid: string, dev: string, status: string, steps: number, at: string) =>
      pool.query(
        `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code, received_at)
         VALUES ($1, $2, now() - interval '1 hour', now(), $3, 'hk', $4, $5, $6)`,
        [uid, dev, steps, status, status === 'accepted' ? null : 'X', at],
      );
    await rec(u.id, 'd1', 'accepted', 500, new Date().toISOString());
    await rec(u.id, 'd2', 'flagged', 70, new Date().toISOString());
    await rec(u2.id, 'd1', 'accepted', 100, new Date(Date.now() - 3 * 86_400_000).toISOString());
    await pool.query(`INSERT INTO transactions (user_id, amount, type) VALUES ($1, 20, 'earn'), ($1, -5, 'redeem')`, [u.id]);
    const res = await get('/admin/overview', sup.headers);
    expect(res.statusCode).toBe(200);
    const m = res.json();
    expect(m).toMatchObject({
      dailyActiveUsers: 1,
      acceptedStepsToday: 500,
      totalCoinsIssued: 20,
      totalCoinsRedeemed: 5,
      pendingRedemptions: 0,
      reviewQueueCount: 1,
    });
    expect(m.totalUsers).toBeGreaterThanOrEqual(3);
    expect((await get('/admin/overview', u.headers)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/admin/overview' })).statusCode).toBe(401);
  });
  it('returns zero-filled per-day trends for up to 90 days (23.3)', async () => {
    const sup = await actor('support');
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const res = await get(`/admin/overview/trends?from=${from}&to=${today}`, sup.headers);
    expect(res.statusCode).toBe(200);
    const days = res.json().days;
    expect(days).toHaveLength(3);
    expect(days[0].date).toBe(from);
    expect(days[2].date).toBe(today);
    expect(days[2].newUsers).toBeGreaterThanOrEqual(1);
    expect(days[0]).toMatchObject({ acceptedSteps: 0, coinsIssued: 0, coinsRedeemed: 0 });
  });
  it('rejects ranges over 90 days, inverted ranges and bad dates (23.3)', async () => {
    const sup = await actor('support');
    const bad = [
      'from=2024-01-01&to=2024-04-10', // 101 days
      'from=2024-02-01&to=2024-01-01',
      'from=2024-02-30&to=2024-03-01',
      'from=nope&to=2024-03-01',
    ];
    for (const q of bad) expect((await get(`/admin/overview/trends?${q}`, sup.headers)).statusCode).toBe(400);
    expect((await get('/admin/overview/trends?from=2024-01-01&to=2024-03-30', sup.headers)).statusCode).toBe(200); // exactly 90
  });
});
