/**
 * Integration tests for system configuration endpoints (Requirements 22.1-22.5).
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

describeDb('admin system config', () => {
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
    // Nourvana points replace steps-to-coins; these tests exercise the legacy engine directly.
    await admin.query("UPDATE system_config SET scoring_mode = 'legacy'");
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
      [`cfg${n}@example.com`, `User ${n}`, role],
    );
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, $2)`, [rows[0]!.id, balance]);
    const token = await signAccessToken(SECRET, { userId: rows[0]!.id, scope: 'admin' });
    return { id: rows[0]!.id, headers: { authorization: `Bearer ${token}` } };
  }
  const put = (headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: 'PUT', url: '/admin/config', headers, payload: payload as object });
  const row = async () =>
    (await pool.query(`SELECT earning_rate, daily_cap FROM system_config WHERE id = 1`)).rows[0];
  const auditCount = async (action: string) =>
    Number((await pool.query(`SELECT count(*) AS n FROM audit_entries WHERE action_type = $1`, [action])).rows[0].n);
  const REASON = 'Quarterly rate review';

  it('Super_Admin reads and updates the config with a before/after Audit_Entry (22.1, 22.5)', async () => {
    const sa = await actor('super_admin');
    const got = await app.inject({ method: 'GET', url: '/admin/config', headers: sa.headers });
    expect(got.statusCode).toBe(200);
    const before = got.json();
    expect(before).toMatchObject({ earningRate: 1000, dailyCap: 10 });

    const res = await put(sa.headers, { earningRate: 500, dailyCap: 0, reason: REASON });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ earningRate: 500, dailyCap: 0 });
    expect(await row()).toEqual({ earning_rate: 500, daily_cap: 0 });

    const audit = await pool.query(`SELECT * FROM audit_entries WHERE action_type = 'config_change'`);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ admin_id: sa.id, reason: REASON });
    expect(audit.rows[0].before_value).toEqual({ earningRate: 1000, dailyCap: 10 });
    expect(audit.rows[0].after_value).toEqual({ earningRate: 500, dailyCap: 0 });
  });

  it('denies Admin and Support with 403 and records access_denied (22.1)', async () => {
    const denied = await auditCount('access_denied');
    const before = await row();
    for (const role of ['admin', 'support']) {
      const a = await actor(role);
      expect((await app.inject({ method: 'GET', url: '/admin/config', headers: a.headers })).statusCode).toBe(403);
      expect((await put(a.headers, { earningRate: 7, dailyCap: 7, reason: REASON })).statusCode).toBe(403);
    }
    expect(await auditCount('access_denied')).toBe(denied + 4);
    expect(await row()).toEqual(before);
  });

  it('enforces Earning_Rate 1..100,000, Daily_Cap 0..10,000 integers and a reason (22.2, 22.3)', async () => {
    const sa = await actor('super_admin');
    const before = await row();
    const audits = await auditCount('config_change');
    const bad = [
      { earningRate: 0, dailyCap: 10 },
      { earningRate: 100_001, dailyCap: 10 },
      { earningRate: 1.5, dailyCap: 10 },
      { earningRate: 100, dailyCap: -1 },
      { earningRate: 100, dailyCap: 10_001 },
      { earningRate: 100, dailyCap: 2.5 },
      { earningRate: 100, dailyCap: 10, reason: 'abcd' },
    ];
    for (const b of bad) {
      expect((await put(sa.headers, { reason: REASON, ...b })).statusCode).toBe(400);
    }
    expect((await put(sa.headers, { earningRate: 100, dailyCap: 10 })).statusCode).toBe(400);
    expect(await row()).toEqual(before);
    expect(await auditCount('config_change')).toBe(audits);

    expect((await put(sa.headers, { earningRate: 1, dailyCap: 10_000, reason: REASON })).statusCode).toBe(200);
    expect((await put(sa.headers, { earningRate: 100_000, dailyCap: 0, reason: REASON })).statusCode).toBe(200);
  });

  it('applies prospectively: existing wallets and transactions are untouched (22.4)', async () => {
    const sa = await actor('super_admin');
    const u = await actor('user', 42);
    await pool.query(
      `INSERT INTO transactions (user_id, amount, type, reason) VALUES ($1, 42, 'adjustment', 'seed')`,
      [u.id],
    );
    const snap = async () => ({
      w: (await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [u.id])).rows,
      t: (await pool.query(`SELECT amount, type FROM transactions WHERE user_id = $1`, [u.id])).rows,
    });
    const before = await snap();
    expect((await put(sa.headers, { earningRate: 10, dailyCap: 5, reason: REASON })).statusCode).toBe(200);
    expect(await snap()).toEqual(before);
    expect(await row()).toEqual({ earning_rate: 10, daily_cap: 5 });
  });
});
