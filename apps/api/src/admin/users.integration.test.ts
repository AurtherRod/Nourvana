/**
 * Integration tests for the Audit service and read-only admin user endpoints
 * (Requirements 15.x, 16.x, 24.1, 24.4, 24.5). Skipped when DATABASE_URL is unset or unreachable.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { recordAudit, redactSecrets, withAudit } from '../audit.js';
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
const enabled = await reachable();
const describeDb = enabled ? describe : describe.skip;
describe('redactSecrets', () => {
  it('removes secret-bearing keys at any depth', () => {
    expect(
      redactSecrets({ a: 1, password_hash: 'x', nested: { mfaSecret: 's', refreshToken: 't', ok: true }, list: [{ token: 'z', k: 2 }] }),
    ).toEqual({ a: 1, nested: { ok: true }, list: [{ k: 2 }] });
  });
});
describeDb('admin user read endpoints', () => {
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
  async function mkUser(o: { email?: string; name?: string; role?: string; status?: string; createdAt?: string; balance?: number } = {}) {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, role, user_status, password_hash, mfa_secret, created_at)
       VALUES ($1, $2, $3, $4, 'HASH', 'MFASECRET', COALESCE($5::timestamptz, now())) RETURNING id`,
      [o.email ?? `u${n}@example.com`, o.name ?? `User ${n}`, o.role ?? 'user', o.status ?? 'active', o.createdAt ?? null],
    );
    const id = rows[0]!.id;
    await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0)`, [id]);
    if (o.balance) {
      await pool.query(`INSERT INTO transactions (user_id, amount, type) VALUES ($1, $2, 'earn')`, [id, o.balance]);
      await pool.query(`UPDATE wallets SET balance = $2 WHERE user_id = $1`, [id, o.balance]);
    }
    return id;
  }
  async function headersFor(role: string) {
    const id = await mkUser({ role });
    const token = await signAccessToken(SECRET, { userId: id, scope: 'admin' });
    return { authorization: `Bearer ${token}` };
  }
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers });
  it('rejects unauthenticated and plain users', async () => {
    expect((await app.inject({ method: 'GET', url: '/admin/users' })).statusCode).toBe(401);
    const id = await mkUser();
    const token = await signAccessToken(SECRET, { userId: id, scope: 'user' });
    expect((await get('/admin/users', { authorization: `Bearer ${token}` })).statusCode).toBe(401);
    const adminScopeUser = { authorization: `Bearer ${await signAccessToken(SECRET, { userId: id, scope: 'admin' })}` };
    expect((await get('/admin/users', adminScopeUser)).statusCode).toBe(403);
  });
  it('searches, filters, sorts and combines, without leaking secrets', async () => {
    const h = await headersFor('support');
    const tag = `zq${randomBytes(3).toString('hex')}`;
    const a = await mkUser({ email: `${tag}.a@example.com`, name: 'Alpha', balance: 5, createdAt: '2023-01-01T00:00:00Z' });
    const b = await mkUser({ email: `b@example.com`, name: `${tag.toUpperCase()} Beta`, balance: 50, status: 'suspended', createdAt: '2023-06-01T00:00:00Z' });
    await mkUser({ email: `c@example.com`, name: `100%${tag}`, role: 'admin', createdAt: '2024-01-01T00:00:00Z' });
    const res = await get(`/admin/users?search=${tag}&sortBy=balance&sortDir=desc`, h);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items.map((u: { id: string }) => u.id).slice(0, 2)).toEqual([b, a]);
    expect(body.total).toBe(3);
    expect(res.body).not.toMatch(/HASH|MFASECRET|password|mfa_secret/i);
    const combined = await get(`/admin/users?search=${tag}&status=suspended&registeredFrom=2023-05-01T00:00:00Z&registeredTo=2023-12-01T00:00:00Z`, h);
    expect(combined.json().items.map((u: { id: string }) => u.id)).toEqual([b]);
    expect((await get(`/admin/users?search=${tag}&role=admin`, h)).json().total).toBe(1);
    const pct = await get(`/admin/users?search=${encodeURIComponent('100%')}`, h);
    expect(pct.json().total).toBe(1);
    const byDate = await get(`/admin/users?search=${tag}&sortBy=createdAt&sortDir=asc`, h);
    expect(byDate.json().items[0].id).toBe(a);
    expect((await get('/admin/users?pageSize=101', h)).statusCode).toBe(400);
    expect((await get('/admin/users?pageSize=100', h)).statusCode).toBe(200);
  });
  it('serves detail and sub-resources, 404 for unknown user', async () => {
    const h = await headersFor('support');
    const id = await mkUser({ balance: 7 });
    const detail = await get(`/admin/users/${id}`, h);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ id, role: 'user', status: 'active', balance: 7, lifetimeCoinsEarned: 7 });
    expect(detail.body).not.toMatch(/HASH|MFASECRET/);
    await pool.query(
      `INSERT INTO step_records (user_id, device_id, start_time, end_time, steps, data_source, status, reason_code)
       VALUES ($1,'d1','2024-01-01T10:00:00Z','2024-01-01T10:10:00Z',100,'pedometer','accepted',NULL),
              ($1,'d1','2024-01-02T10:00:00Z','2024-01-02T10:10:00Z',100,'pedometer','rejected','cadence')`,
      [id],
    );
    const steps = await get(`/admin/users/${id}/step-records`, h);
    expect(steps.json().items.map((s: { status: string }) => s.status)).toEqual(['rejected', 'accepted']);
    expect(steps.json().items[0].reasonCode).toBe('cadence');
    expect((await get(`/admin/users/${id}/step-records?status=accepted`, h)).json().total).toBe(1);
    expect((await get(`/admin/users/${id}/step-records?from=2024-01-02T00:00:00Z&to=2024-01-03T00:00:00Z`, h)).json().total).toBe(1);
    await pool.query(`INSERT INTO device_tokens (user_id, device_id, token, platform) VALUES ($1,'d2','tok-secret','ios')`, [id]);
    const devices = await get(`/admin/users/${id}/devices`, h);
    expect(devices.body).not.toContain('tok-secret');
    expect(devices.json().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId: 'd1', hasDeviceToken: false }),
        expect.objectContaining({ deviceId: 'd2', platform: 'ios', hasDeviceToken: true }),
      ]),
    );
    const tx = await get(`/admin/users/${id}/transactions?pageSize=100`, h);
    expect(tx.json().items).toHaveLength(1);
    expect((await get(`/admin/users/${id}/redemptions`, h)).json().total).toBe(0);
    const missing = '00000000-0000-4000-8000-000000000000';
    for (const p of ['', '/transactions', '/step-records', '/redemptions', '/devices']) {
      expect((await get(`/admin/users/${missing}${p}`, h)).statusCode).toBe(404);
    }
  });
  it('audit entries are redacted and roll back with the action', async () => {
    const adminId = await mkUser({ role: 'admin' });
    await recordAudit(pool, { adminId, actionType: 't', before: { passwordHash: 'x', a: 1 }, after: { mfa_secret: 's' } });
    const { rows } = await pool.query(`SELECT before_value, after_value FROM audit_entries WHERE action_type = 't'`);
    expect(rows[0]).toEqual({ before_value: { a: 1 }, after_value: {} });
    const target = await mkUser();
    await expect(
      withAudit(pool as unknown as Db, async (tx, audit) => {
        await tx.query(`UPDATE users SET display_name = 'Changed' WHERE id = $1`, [target]);
        await audit({ adminId: '00000000-0000-4000-8000-000000000000', actionType: 'x' }); // FK violation
      }),
    ).rejects.toThrow();
    const after = await pool.query(`SELECT display_name FROM users WHERE id = $1`, [target]);
    expect(after.rows[0].display_name).not.toBe('Changed');
  });
});
